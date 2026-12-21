// Perguntas em linguagem natural sobre as finanças ("Quanto gastei com delivery em novembro?").
// O Claude responde usando ferramentas somente-leitura. Todas as consultas usam o JWT do próprio
// usuário (RLS valendo): esta função nunca usa a service role.
import Anthropic from 'npm:@anthropic-ai/sdk@1.23.0'
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

// Haiku 5.5: rápido e barato, suficiente para escolher ferramentas e resumir números.
// Dá para trocar sem novo deploy com o secret CLAUDE_MODEL (ex.: claude-sonnet-5-5).
const MODELO = Deno.env.get('CLAUDE_MODEL') || 'claude-haiku-5-5'
const MAX_PERGUNTA = 500
const MAX_HISTORICO = 10
const MAX_TEXTO_HISTORICO = 2000
const MAX_RODADAS = 8
const FUSO = '-03:00' // America/Sao_Paulo (sem horário de verão desde 2019)

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })
}

// ---------- datas ----------
const reData = /^\d{4}-\d{2}-\d{2}$/
function hojeBrasilia() {
  return new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
}
function inicioDoDia(d: string) {
  return `${d}T00:00:00${FUSO}`
}
function inicioDoDiaSeguinte(d: string) {
  const x = new Date(`${d}T12:00:00Z`)
  x.setUTCDate(x.getUTCDate() + 1)
  return inicioDoDia(x.toISOString().slice(0, 10))
}
function dataLocal(iso: string) {
  return new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 16).replace('T', ' ')
}

// ---------- consultas ----------
type Linha = {
  data: string
  valor: number | string
  tipo: string
  descricao: string | null
  estabelecimento: string | null
  ignorada: boolean
  parcela_atual: number | null
  parcelas_total: number | null
  categoria_id: string | null
  conta_id: string | null
}

type Filtros = {
  data_inicio?: string
  data_fim?: string
  categoria?: string
  conta?: string
  estabelecimento_contem?: string
  tipo?: 'despesa' | 'receita' | 'transferencia'
  incluir_ignoradas?: boolean
}

class ErroFerramenta extends Error {}

const limparBusca = (s: string) => s.replace(/[%_,()*\\"']/g, ' ').trim().slice(0, 60)

async function nomes(sb: SupabaseClient) {
  const [cats, contas] = await Promise.all([
    sb.from('categorias').select('id, nome, tipo').order('nome'),
    sb.from('contas').select('id, nome, tipo, instituicao, final_cartao').order('nome'),
  ])
  if (cats.error) throw new Error(cats.error.message)
  if (contas.error) throw new Error(contas.error.message)
  return { categorias: cats.data, contas: contas.data }
}

async function buscarLinhas(sb: SupabaseClient, f: Filtros, maximo = 20000): Promise<Linha[]> {
  for (const k of ['data_inicio', 'data_fim'] as const) {
    if (f[k] && !reData.test(f[k]!)) throw new ErroFerramenta(`${k} deve estar no formato AAAA-MM-DD`)
  }
  let catIds: string[] | null = null
  let contaIds: string[] | null = null
  if (f.categoria) {
    const { data, error } = await sb.from('categorias').select('id').ilike('nome', `%${limparBusca(f.categoria)}%`)
    if (error) throw new Error(error.message)
    catIds = data.map((c) => c.id)
    if (catIds.length === 0) throw new ErroFerramenta(`Nenhuma categoria parecida com "${f.categoria}". Use listar_categorias_e_contas.`)
  }
  if (f.conta) {
    const termo = limparBusca(f.conta)
    const { data, error } = await sb
      .from('contas')
      .select('id')
      .or(`nome.ilike."%${termo}%",instituicao.ilike."%${termo}%",final_cartao.eq."${termo}"`)
    if (error) throw new Error(error.message)
    contaIds = data.map((c) => c.id)
    if (contaIds.length === 0) throw new ErroFerramenta(`Nenhuma conta parecida com "${f.conta}". Use listar_categorias_e_contas.`)
  }

  const linhas: Linha[] = []
  const pagina = 1000
  for (let de = 0; de < maximo; de += pagina) {
    let q = sb
      .from('transacoes')
      .select('data, valor, tipo, descricao, estabelecimento, ignorada, parcela_atual, parcelas_total, categoria_id, conta_id')
      .order('data', { ascending: false })
      .range(de, de + pagina - 1)
    if (f.data_inicio) q = q.gte('data', inicioDoDia(f.data_inicio))
    if (f.data_fim) q = q.lt('data', inicioDoDiaSeguinte(f.data_fim))
    if (f.tipo) q = q.eq('tipo', f.tipo)
    if (!f.incluir_ignoradas) q = q.eq('ignorada', false)
    if (catIds) q = q.in('categoria_id', catIds)
    if (contaIds) q = q.in('conta_id', contaIds)
    if (f.estabelecimento_contem) {
      const t = limparBusca(f.estabelecimento_contem)
      if (t) q = q.or(`estabelecimento.ilike."%${t}%",descricao.ilike."%${t}%"`)
    }
    const { data, error } = await q
    if (error) throw new Error(error.message)
    linhas.push(...(data as Linha[]))
    if (data.length < pagina) break
  }
  return linhas
}

const reais = (v: number) => Math.round(v * 100) / 100
const n = (v: number | string) => Number(v)

async function executar(sb: SupabaseClient, nome: string, entrada: Record<string, unknown>) {
  const f = entrada as Filtros & Record<string, unknown>
  switch (nome) {
    case 'listar_categorias_e_contas': {
      const { categorias, contas } = await nomes(sb)
      return {
        categorias: categorias.map((c) => ({ nome: c.nome, tipo: c.tipo })),
        contas: contas.map((c) => ({ nome: c.nome, tipo: c.tipo, instituicao: c.instituicao, final_cartao: c.final_cartao })),
      }
    }
    case 'resumo_por_periodo': {
      const linhas = await buscarLinhas(sb, { ...f, tipo: undefined })
      let despesas = 0, receitas = 0, transf = 0, qd = 0, qr = 0
      for (const l of linhas) {
        const v = n(l.valor)
        if (l.tipo === 'despesa') { despesas += v; qd++ }
        else if (l.tipo === 'receita') { receitas += v; qr++ }
        else transf += v
      }
      return {
        periodo: { inicio: f.data_inicio ?? 'início', fim: f.data_fim ?? 'hoje' },
        total_gasto: reais(-despesas),
        quantidade_gastos: qd,
        total_recebido: reais(receitas),
        quantidade_recebimentos: qr,
        saldo_do_periodo: reais(receitas + despesas),
        transferencias_liquidas: reais(transf),
        observacao: 'Despesas têm valor negativo no banco; aqui total_gasto já está positivo. Ignoradas ficam de fora.',
      }
    }
    case 'gastos_por_categoria': {
      const tipo = (f.tipo as Filtros['tipo']) ?? 'despesa'
      const [linhas, { categorias }] = await Promise.all([buscarLinhas(sb, { ...f, tipo }), nomes(sb)])
      const nomeCat = new Map(categorias.map((c) => [c.id, c.nome]))
      const soma = new Map<string, { total: number; quantidade: number }>()
      for (const l of linhas) {
        const k = (l.categoria_id && nomeCat.get(l.categoria_id)) || 'Sem categoria'
        const s = soma.get(k) ?? { total: 0, quantidade: 0 }
        s.total += Math.abs(n(l.valor))
        s.quantidade++
        soma.set(k, s)
      }
      const lista = [...soma.entries()]
        .map(([categoria, s]) => ({ categoria, total: reais(s.total), quantidade: s.quantidade }))
        .sort((a, b) => b.total - a.total)
      return { tipo, total_geral: reais(lista.reduce((a, b) => a + b.total, 0)), categorias: lista }
    }
    case 'gastos_por_estabelecimento': {
      const linhas = await buscarLinhas(sb, { ...f, tipo: 'despesa' })
      const soma = new Map<string, { total: number; quantidade: number }>()
      for (const l of linhas) {
        const k = l.estabelecimento || l.descricao || 'sem descrição'
        const s = soma.get(k) ?? { total: 0, quantidade: 0 }
        s.total += -n(l.valor)
        s.quantidade++
        soma.set(k, s)
      }
      const limite = Math.min(Math.max(Number(f.limite) || 15, 1), 50)
      return {
        estabelecimentos: [...soma.entries()]
          .map(([estabelecimento, s]) => ({ estabelecimento, total: reais(s.total), quantidade: s.quantidade }))
          .sort((a, b) => b.total - a.total)
          .slice(0, limite),
        total_de_estabelecimentos: soma.size,
      }
    }
    case 'buscar_transacoes': {
      const limite = Math.min(Math.max(Number(f.limite) || 20, 1), 50)
      const [linhas, { categorias, contas }] = await Promise.all([buscarLinhas(sb, f), nomes(sb)])
      const nomeCat = new Map(categorias.map((c) => [c.id, c.nome]))
      const nomeConta = new Map(contas.map((c) => [c.id, c.nome]))
      const ordenadas =
        f.ordenar === 'maior_valor' ? [...linhas].sort((a, b) => Math.abs(n(b.valor)) - Math.abs(n(a.valor))) : linhas
      return {
        encontradas: linhas.length,
        soma_dos_valores: reais(linhas.reduce((a, l) => a + n(l.valor), 0)),
        mostrando: Math.min(limite, linhas.length),
        transacoes: ordenadas.slice(0, limite).map((l) => ({
          data: dataLocal(l.data),
          valor: n(l.valor),
          tipo: l.tipo,
          estabelecimento: l.estabelecimento,
          descricao: l.descricao,
          categoria: (l.categoria_id && nomeCat.get(l.categoria_id)) || null,
          conta: (l.conta_id && nomeConta.get(l.conta_id)) || null,
          parcela: l.parcelas_total ? `${l.parcela_atual ?? '?'}/${l.parcelas_total}` : null,
          ignorada: l.ignorada || undefined,
        })),
      }
    }
    default:
      throw new ErroFerramenta(`Ferramenta desconhecida: ${nome}`)
  }
}

// ---------- ferramentas para o Claude ----------
const periodo = {
  data_inicio: { type: 'string', description: 'Primeiro dia, AAAA-MM-DD (horário de Brasília). Omitir = desde o começo.' },
  data_fim: { type: 'string', description: 'Último dia (inclusive), AAAA-MM-DD. Omitir = até hoje.' },
  categoria: { type: 'string', description: 'Parte do nome da categoria (ex.: "delivery").' },
  conta: { type: 'string', description: 'Parte do nome da conta/cartão, instituição ou 4 últimos dígitos.' },
  estabelecimento_contem: { type: 'string', description: 'Texto contido no estabelecimento ou descrição (ex.: "ifood").' },
  incluir_ignoradas: { type: 'boolean', description: 'Incluir transações marcadas como ignoradas. Padrão: false.' },
} as const

const TOOLS: Anthropic.Tool[] = [
  {
    name: 'listar_categorias_e_contas',
    description: 'Lista os nomes das categorias e das contas/cartões do usuário. Use para descobrir o nome certo antes de filtrar.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'resumo_por_periodo',
    description: 'Totais de um período: quanto gastou (despesas), quanto recebeu (receitas), saldo e quantidades. Aceita filtros.',
    input_schema: { type: 'object', properties: { ...periodo } },
  },
  {
    name: 'gastos_por_categoria',
    description: 'Soma por categoria no período, do maior para o menor. tipo padrão: despesa.',
    input_schema: {
      type: 'object',
      properties: { ...periodo, tipo: { type: 'string', enum: ['despesa', 'receita', 'transferencia'] } },
    },
  },
  {
    name: 'gastos_por_estabelecimento',
    description: 'Soma das despesas por estabelecimento no período, do maior para o menor.',
    input_schema: { type: 'object', properties: { ...periodo, limite: { type: 'integer', description: '1 a 50, padrão 15' } } },
  },
  {
    name: 'buscar_transacoes',
    description:
      'Lista transações com filtros. Devolve também quantas foram encontradas e a soma. Valores: negativo = saída, positivo = entrada. Use ordenar="maior_valor" para achar os maiores gastos.',
    input_schema: {
      type: 'object',
      properties: {
        ...periodo,
        tipo: { type: 'string', enum: ['despesa', 'receita', 'transferencia'] },
        ordenar: { type: 'string', enum: ['data', 'maior_valor'], description: 'Padrão: data (mais recentes primeiro).' },
        limite: { type: 'integer', description: '1 a 50, padrão 20' },
      },
    },
  },
]

function sistema() {
  const hoje = hojeBrasilia()
  const dia = new Date(`${hoje}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', timeZone: 'UTC' })
  return `Você é o assistente do FinTrack, um app pessoal de finanças de uma única pessoa no Brasil.
Hoje é ${dia}, ${hoje} (horário de Brasília).
Responda perguntas sobre as transações do usuário usando as ferramentas; nunca invente números.
- Interprete datas relativas a partir de hoje ("novembro" sem ano = o novembro mais recente que já começou; "este mês" = do dia 1 até hoje).
- Se a categoria ou conta não estiver clara, consulte listar_categorias_e_contas e escolha a mais provável; diga qual usou.
- "Gasto" = despesas. Transações ignoradas ficam fora dos totais.
- Responda em português do Brasil, de forma curta e direta, com valores no formato R$ 1.234,56 e datas como 15/11.
- Texto simples, sem Markdown (nada de **, #, tabelas). Para listas, use linhas começando com "• ".
- Se não houver dados no período, diga isso claramente.
- Se a pergunta não for sobre as finanças do usuário, explique em uma frase que você só responde sobre as finanças dele no FinTrack.`
}

type ItemHistorico = { papel: 'usuario' | 'assistente'; texto: string }

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return json({ erro: 'Use POST' }, 405)

  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ erro: 'Entre no FinTrack para perguntar.', codigo: 'sem_login' }, 401)

  const chave = Deno.env.get('ANTHROPIC_API_KEY')
  if (!chave) {
    return json(
      { erro: 'Falta configurar a chave da API do Claude no servidor (secret ANTHROPIC_API_KEY).', codigo: 'sem_chave' },
      503,
    )
  }

  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  })
  const { data: user, error: errUser } = await sb.auth.getUser(auth.slice(7))
  if (errUser || !user.user) return json({ erro: 'Sessão inválida. Entre de novo.', codigo: 'sem_login' }, 401)

  let corpo: { pergunta?: unknown; historico?: unknown }
  try {
    corpo = await req.json()
  } catch {
    return json({ erro: 'Corpo inválido.', codigo: 'entrada' }, 400)
  }
  const pergunta = typeof corpo.pergunta === 'string' ? corpo.pergunta.trim() : ''
  if (!pergunta) return json({ erro: 'Escreva uma pergunta.', codigo: 'entrada' }, 400)
  if (pergunta.length > MAX_PERGUNTA)
    return json({ erro: `A pergunta pode ter até ${MAX_PERGUNTA} caracteres.`, codigo: 'entrada' }, 400)

  const historico: ItemHistorico[] = Array.isArray(corpo.historico)
    ? (corpo.historico as ItemHistorico[])
        .filter((h) => h && (h.papel === 'usuario' || h.papel === 'assistente') && typeof h.texto === 'string' && h.texto.trim())
        .slice(-MAX_HISTORICO)
    : []
  const messages: Anthropic.MessageParam[] = []
  for (const h of historico) {
    if (messages.length === 0 && h.papel !== 'usuario') continue // a conversa começa pelo usuário
    messages.push({ role: h.papel === 'usuario' ? 'user' : 'assistant', content: h.texto.slice(0, MAX_TEXTO_HISTORICO) })
  }
  messages.push({ role: 'user', content: pergunta })

  const claude = new Anthropic({ apiKey: chave, maxRetries: 1, timeout: 60_000 })
  try {
    for (let rodada = 0; rodada < MAX_RODADAS; rodada++) {
      const resp = await claude.messages.create({
        model: MODELO,
        max_tokens: 8000,
        output_config: { effort: 'medium' },
        system: sistema(),
        tools: TOOLS,
        messages,
      })

      if (resp.stop_reason === 'refusal') {
        return json({ resposta: 'Não consegui responder essa pergunta. Tente reformular.', modelo: MODELO })
      }
      if (resp.stop_reason !== 'tool_use') {
        const texto = resp.content
          .filter((b): b is Anthropic.TextBlock => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim()
        return json({ resposta: texto || 'Não consegui montar uma resposta. Tente perguntar de outro jeito.', modelo: MODELO })
      }

      messages.push({ role: 'assistant', content: resp.content })
      const usos = resp.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
      const resultados: Anthropic.ToolResultBlockParam[] = await Promise.all(
        usos.map(async (u) => {
          try {
            const r = await executar(sb, u.name, (u.input ?? {}) as Record<string, unknown>)
            return { type: 'tool_result' as const, tool_use_id: u.id, content: JSON.stringify(r) }
          } catch (e) {
            const msg = e instanceof ErroFerramenta ? e.message : 'Erro ao consultar o banco: ' + (e as Error).message
            return { type: 'tool_result' as const, tool_use_id: u.id, content: msg, is_error: true }
          }
        }),
      )
      messages.push({ role: 'user', content: resultados })
    }
    return json({ resposta: 'A pergunta precisou de consultas demais. Tente algo mais específico.', modelo: MODELO })
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return json({ erro: 'A chave da API do Claude configurada no servidor foi recusada.', codigo: 'chave_invalida' }, 502)
    }
    if (e instanceof Anthropic.RateLimitError) {
      return json({ erro: 'Muitas perguntas seguidas. Espere um pouco e tente de novo.', codigo: 'limite' }, 429)
    }
    if (e instanceof Anthropic.APIError) {
      console.error('Claude API', e.status, e.message)
      const semCredito = e.status === 400 && /credit balance/i.test(e.message)
      return json(
        {
          erro: semCredito
            ? 'A conta da API do Claude está sem créditos.'
            : `O Claude não respondeu agora (erro ${e.status ?? 'de conexão'}). Tente de novo.`,
          codigo: semCredito ? 'sem_credito' : 'claude',
        },
        502,
      )
    }
    console.error(e)
    return json({ erro: 'Erro inesperado ao responder.', codigo: 'interno' }, 500)
  }
})
