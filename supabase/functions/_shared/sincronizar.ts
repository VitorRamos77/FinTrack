// Traz contas, saldos, faturas e lançamentos do Open Finance (Meu Pluggy) para as tabelas do app.
// Regra principal: cada movimentação aparece UMA vez. Se a compra já entrou por notificação ou à mão,
// o dado do banco se junta àquela linha (e a categoria escolhida é mantida).
import { categorizar, chaveBusca, type CategoriaNome, type Regra } from './categorizar.ts'
import {
  diaBR,
  distanciaDias,
  instituicaoDasContas,
  somarDias,
  traduzir,
  type ContaPluggy,
  type LancamentoBanco,
  type Pluggy,
} from './pluggy.ts'

// deno-lint-ignore no-explicit-any
type Cliente = { from: (tabela: string) => any }

export type Conexao = { id: string; user_id: string; item_id: string; instituicao: string | null; primeira_carga: boolean }
type Conta = {
  id: string
  nome: string
  tipo: string
  instituicao: string | null
  final_cartao: string | null
  monitorada: boolean
  decidida: boolean
  externo_id: string | null
  conexao_id: string | null
  dia_fechamento: number | null
  dia_vencimento: number | null
}
export type Existente = {
  id: string
  conta_id: string | null
  categoria_id: string | null
  data: string
  valor: number | string
  tipo: string
  origem: string
  estabelecimento: string | null
  descricao: string | null
  parcela_atual: number | null
  parcelas_total: number | null
  ignorada: boolean
  duplicada_de: string | null
  externo_id: string | null
  externo_valor: number | string | null
  externo_ausente: boolean
}
export type ResumoSync = { contas: number; novas: number; juntadas: number; religadas: number; ausentes: number }

const COLUNAS_CONTA = 'id, nome, tipo, instituicao, final_cartao, monitorada, decidida, externo_id, conexao_id, dia_fechamento, dia_vencimento'
const COLUNAS_TX =
  'id, conta_id, categoria_id, data, valor, tipo, origem, estabelecimento, descricao, parcela_atual, parcelas_total, ignorada, duplicada_de, externo_id, externo_valor, externo_ausente'
const NOMES: Record<string, string> = { inter: 'Inter', bb: 'Banco do Brasil' }
const DIAS_PRIMEIRA = 365
const DIAS_NORMAL = 60

const igual = (a: number | string, b: number) => Math.abs(Number(a) - b) < 0.005
const falhar = (onde: string, e: { message: string } | null) => {
  if (e) throw new Error(`${onde}: ${e.message}`)
}

/** Os dois nomes têm alguma palavra de 4+ letras em comum? null = falta um dos nomes. */
export function nomesParecidos(a: string | null, b: string | null): boolean | null {
  const palavras = (s: string | null) => chaveBusca(s).split(/[^A-Z0-9]+/).filter((p) => p.length >= 4)
  const [x, y] = [palavras(a), palavras(b)]
  if (!x.length || !y.length) return null
  return x.some((p) => y.some((q) => p.startsWith(q) || q.startsWith(p)))
}

export type Casamento = {
  iguais: [LancamentoBanco, Existente][]
  religar: [LancamentoBanco, Existente][]
  juntar: [LancamentoBanco, Existente, boolean][] // o booleano diz se a notificação trazia o total parcelado
  novas: LancamentoBanco[]
  orfas: Existente[]
}

/** Decide, sem tocar no banco, o que fazer com cada lançamento de uma conta. */
export function casar(
  banco: LancamentoBanco[],
  existentes: Existente[],
  conta: Pick<Conta, 'id' | 'instituicao' | 'final_cartao' | 'monitorada'>,
  contas: Map<string, Pick<Conta, 'instituicao' | 'final_cartao' | 'monitorada'>>,
): Casamento {
  const r: Casamento = { iguais: [], religar: [], juntar: [], novas: [], orfas: [] }
  const porId = new Map(existentes.filter((e) => e.externo_id).map((e) => [e.externo_id!, e]))
  const idsBanco = new Set(banco.map((b) => b.externo_id))
  const usados = new Set<string>()
  const restantes = new Set<LancamentoBanco>()
  for (const b of banco) {
    const e = porId.get(b.externo_id)
    if (e) {
      r.iguais.push([b, e])
      usados.add(e.id)
    } else restantes.add(b)
  }

  // Pares do melhor para o pior; cada lado só entra em um par.
  function escolher<T>(pares: { b: LancamentoBanco; e: Existente; nota: number; extra: T }[], usar: (b: LancamentoBanco, e: Existente, extra: T) => void) {
    pares.sort((x, y) => x.nota - y.nota)
    for (const p of pares) {
      if (!restantes.has(p.b) || usados.has(p.e.id)) continue
      restantes.delete(p.b)
      usados.add(p.e.id)
      usar(p.b, p.e, p.extra)
    }
  }

  // 1) O banco reapresentou a compra com outro id (acontece no fechamento da fatura).
  const soltas = existentes.filter((e) => e.externo_id && !idsBanco.has(e.externo_id) && e.conta_id === conta.id)
  const paresId: { b: LancamentoBanco; e: Existente; nota: number; extra: null }[] = []
  for (const b of restantes)
    for (const e of soltas) {
      if (!igual(e.externo_valor ?? e.valor, b.valor)) continue
      if (b.parcela_atual && e.parcela_atual && b.parcela_atual !== e.parcela_atual) continue
      const d = Math.abs(distanciaDias(diaBR(e.data), b.dia))
      const parecido = nomesParecidos(e.estabelecimento ?? e.descricao, b.estabelecimento ?? b.descricao)
      if (d > 5 || (parecido === false && d > 1)) continue
      paresId.push({ b, e, nota: d * 10 + (parecido ? 0 : 3), extra: null })
    }
  escolher(paresId, (b, e) => r.religar.push([b, e]))

  // 2) A compra já entrou por notificação ou à mão.
  const candidatas = existentes.filter((e) => {
    if (e.externo_id || e.duplicada_de || e.origem === 'importacao') return false
    const c = e.conta_id ? contas.get(e.conta_id) : undefined
    if (!c || e.conta_id === conta.id) return true
    if (c.instituicao && c.instituicao !== 'samsung_wallet' && c.instituicao !== conta.instituicao) return false
    // Conta desligada no banco não pode esconder um lançamento que está contando.
    return conta.monitorada || !c.monitorada
  })
  const pares: { b: LancamentoBanco; e: Existente; nota: number; extra: boolean }[] = []
  for (const b of restantes)
    for (const e of candidatas) {
      const n = b.parcelas_total
      const total = !!n && e.origem === 'notificacao' && e.parcelas_total === n && Math.abs(Number(e.valor) - n * b.valor) <= 0.02 * n
      if (!total && !igual(e.valor, b.valor)) continue
      // O banco pode datar a compra alguns dias depois; quase nunca antes.
      const d = distanciaDias(diaBR(e.data), b.dia)
      if (d < (e.origem === 'manual' ? -3 : -1) || d > 5) continue
      const parecido = nomesParecidos(e.estabelecimento, b.estabelecimento)
      if (parecido === false && Math.abs(d) > 2) continue
      const c = e.conta_id ? contas.get(e.conta_id) : undefined
      const finais = c?.final_cartao && b.final_cartao ? c.final_cartao === b.final_cartao || c.final_cartao === conta.final_cartao : null
      if (finais === false && !parecido) continue
      const nota = Math.abs(d) * 10 + (parecido ? 0 : parecido === null ? 2 : 5) + (finais ? 0 : 1) + (total ? (b.parcela_atual ?? 1) - 1 : 0)
      pares.push({ b, e, nota, extra: total })
    }
  escolher(pares, (b, e, total) => r.juntar.push([b, e, total]))

  r.novas = [...restantes].sort((a, b) => (a.data < b.data ? -1 : 1))
  r.orfas = soltas.filter((e) => !usados.has(e.id))
  return r
}

async function lerTudo<T>(consulta: () => { range: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> }) {
  const tudo: T[] = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await consulta().range(i, i + 999)
    falhar('leitura', error)
    tudo.push(...(data ?? []))
    if ((data ?? []).length < 1000) return tudo
  }
}

async function emLotes<T>(itens: T[], n: number, f: (x: T) => Promise<void>) {
  for (let i = 0; i < itens.length; i += n) await Promise.all(itens.slice(i, i + n).map(f))
}

/** Sincroniza uma conexão. Lança erro se algo impedir a leitura completa. */
export async function sincronizarConexao(db: Cliente, pluggy: Pluggy, cx: Conexao, agora = new Date()): Promise<ResumoSync> {
  const uid = cx.user_id
  const resumo: ResumoSync = { contas: 0, novas: 0, juntadas: 0, religadas: 0, ausentes: 0 }
  const inicio = new Date().toISOString()

  const item = await pluggy.item(cx.item_id)
  const situacao = { status: item.status, consentimento_ate: item.consentExpiresAt ?? null }
  if (item.status === 'LOGIN_ERROR') {
    const erro = 'A autorização venceu ou foi cancelada. Entre em passport.pluggy.ai e autorize o banco de novo.'
    await db.from('conexoes_banco').update({ ...situacao, erro }).eq('id', cx.id)
    await avisar(db, uid, `conexao:${cx.id}:${diaBR(agora).slice(0, 7)}`, 'Banco desconectado', `${NOMES[cx.instituicao ?? ''] ?? 'Um banco'} parou de enviar dados. Autorize de novo no Pluggy Passport.`)
    throw new Error(erro)
  }
  if (item.status === 'UPDATING' && !item.lastUpdatedAt) throw new Error('O Meu Pluggy ainda está lendo o banco pela primeira vez. Tente de novo em alguns minutos.')

  const externas = await pluggy.contas(cx.item_id)
  if (externas.length === 0) throw new Error('O Meu Pluggy não devolveu nenhuma conta desta conexão. Confira se ela está liberada em "Acesso via API".')
  const instituicao = instituicaoDasContas(externas) ?? cx.instituicao
  const corteMs = Math.min(item.lastUpdatedAt ? Date.parse(item.lastUpdatedAt) : agora.getTime(), agora.getTime())
  const corte = new Date(corteMs).toISOString()

  const [rk, rc, rr] = await Promise.all([
    db.from('contas').select(COLUNAS_CONTA).eq('user_id', uid),
    db.from('categorias').select('id, nome').eq('user_id', uid),
    db.from('regras_categoria').select('padrao, categoria_id').eq('user_id', uid),
  ])
  for (const x of [rk, rc, rr]) falhar('leitura', x.error)
  const contas: Conta[] = rk.data ?? []
  const categorias: CategoriaNome[] = rc.data ?? []
  const regras: Regra[] = rr.data ?? []
  const idCategoria = (nome: string | null) => (nome ? (categorias.find((c) => chaveBusca(c.nome) === chaveBusca(nome))?.id ?? null) : null)

  const de = somarDias(diaBR(agora), -(cx.primeira_carga ? DIAS_PRIMEIRA : DIAS_NORMAL))
  const ate = somarDias(diaBR(agora), 1)
  // Só acredita que algo sumiu quando a última leitura do banco terminou bem.
  const leituraBoa = item.status === 'UPDATED' && item.executionStatus !== 'PARTIAL_SUCCESS'

  for (const ext of externas) {
    if (ext.currencyCode && ext.currencyCode !== 'BRL') continue
    const conta = await acharConta(db, uid, cx.id, instituicao, ext, contas)
    resumo.contas++

    if (ext.type === 'CREDIT') await trazerFaturas(db, pluggy, uid, conta, ext)
    if (ext.balance != null) await gravarSaldo(db, uid, conta.id, ext.type === 'CREDIT' ? -ext.balance : ext.balance, corte)

    const banco: LancamentoBanco[] = []
    const vistos = new Set<string>()
    for (const t of await pluggy.transacoes(ext.id, de, ate)) {
      const l = vistos.has(t.id) ? null : traduzir(t, ext, corte)
      vistos.add(t.id)
      if (l) banco.push(l)
    }

    const existentes = await lerTudo<Existente>(() =>
      db.from('transacoes').select(COLUNAS_TX).eq('user_id', uid).gte('data', somarDias(de, -7) + 'T00:00:00.000Z').order('id'),
    )
    // Linhas cuja data foi mudada à mão podem estar fora da janela: procura pelo id do banco.
    const conhecidos = new Set(existentes.map((e) => e.externo_id))
    const faltam = banco.map((b) => b.externo_id).filter((id) => !conhecidos.has(id))
    for (let i = 0; i < faltam.length; i += 100) {
      const { data, error } = await db.from('transacoes').select(COLUNAS_TX).eq('user_id', uid).in('externo_id', faltam.slice(i, i + 100))
      falhar('leitura', error)
      existentes.push(...(data ?? []))
    }

    const c = casar(banco, existentes, conta, new Map(contas.map((k) => [k.id, k])))
    const mudar = async (id: string, dados: Record<string, unknown>) => {
      const { error } = await db.from('transacoes').update(dados).eq('id', id).eq('user_id', uid)
      falhar('atualizar lançamento', error)
    }
    /** O que muda numa linha já ligada ao banco, sem desfazer edições do usuário. */
    const acertos = (b: LancamentoBanco, e: Existente) => ({
      ...(e.externo_id !== b.externo_id ? { externo_id: b.externo_id } : {}),
      ...(e.externo_valor == null || !igual(e.externo_valor, b.valor)
        ? { externo_valor: b.valor, ...(e.externo_valor != null && igual(e.valor, Number(e.externo_valor)) ? { valor: b.valor } : {}) }
        : {}),
      ...(e.externo_ausente ? { externo_ausente: false, ignorada: !conta.monitorada } : {}),
      ...(e.conta_id ? {} : { conta_id: conta.id }),
      // Carga completa: refaz nome, tipo e categoria que faltar. Categoria já escolhida não muda.
      ...(cx.primeira_carga && e.origem === 'importacao'
        ? {
            tipo: b.tipo,
            estabelecimento: b.estabelecimento,
            ...(e.categoria_id ? {} : { categoria_id: categorizar(b, regras, categorias) ?? idCategoria(b.sugestao) }),
          }
        : {}),
    })

    await emLotes([...c.iguais, ...c.religar], 10, async ([b, e]) => {
      const d = acertos(b, e)
      if (Object.keys(d).length) await mudar(e.id, d)
    })
    resumo.religadas += c.religar.length

    await emLotes(c.juntar, 10, async ([b, e, total]) => {
      const antiga = e.conta_id ? contas.find((k) => k.id === e.conta_id) : undefined
      const categoria = categorizar(b, regras, categorias) ?? idCategoria(b.sugestao)
      // O banco sabe pelo CPF que é transferência entre contas suas; a notificação não sabia.
      const virou = b.tipo === 'transferencia' && e.tipo !== 'transferencia' && (!e.categoria_id || e.categoria_id === idCategoria('Outras receitas'))
      await mudar(e.id, {
        externo_id: b.externo_id,
        externo_valor: b.valor,
        conta_id: conta.id,
        ...(total ? { valor: b.valor, parcela_atual: b.parcela_atual ?? 1 } : {}),
        ...(e.estabelecimento || !b.estabelecimento ? {} : { estabelecimento: b.estabelecimento }),
        ...(virou ? { tipo: 'transferencia', categoria_id: categoria } : e.categoria_id || e.tipo !== b.tipo ? {} : { categoria_id: categoria }),
        // Estava fora dos totais só porque o cartão da Wallet não é monitorado; no banco, é.
        ...(e.ignorada && antiga && !antiga.monitorada && conta.monitorada ? { ignorada: false } : {}),
      })
    })
    resumo.juntadas += c.juntar.length

    const linhas = c.novas.map((b) => ({
      user_id: uid,
      conta_id: conta.id,
      categoria_id: categorizar(b, regras, categorias) ?? idCategoria(b.sugestao),
      data: b.data,
      valor: b.valor,
      tipo: b.tipo,
      descricao: b.descricao,
      estabelecimento: b.estabelecimento,
      origem: 'importacao',
      parcela_atual: b.parcela_atual,
      parcelas_total: b.parcelas_total,
      ignorada: !conta.monitorada,
      externo_id: b.externo_id,
      externo_valor: b.valor,
    }))
    for (let i = 0; i < linhas.length; i += 200) {
      const { error } = await db.from('transacoes').upsert(linhas.slice(i, i + 200), { onConflict: 'user_id,externo_id', ignoreDuplicates: true })
      falhar('gravar lançamentos', error)
    }
    resumo.novas += linhas.length

    // Sumiu do banco (compra cancelada, pré-autorização): sai dos totais, mas não é apagado.
    if (leituraBoa && banco.length > 0) {
      const sumidas = c.orfas.filter((e) => !e.externo_ausente && diaBR(e.data) > somarDias(de, 5))
      await emLotes(sumidas, 10, (e) =>
        mudar(e.id, e.origem === 'importacao' ? { externo_ausente: true, ignorada: true } : { externo_id: null, externo_valor: null }),
      )
      resumo.ausentes += sumidas.length
    }
  }

  await trazerInvestimentos(db, pluggy, uid, cx, instituicao, contas, corte)

  // A primeira carga traz meses de histórico: os alertas dela não devem encher o celular.
  if (cx.primeira_carga) {
    await db.from('avisos').update({ entregue_em: new Date().toISOString() }).eq('user_id', uid).eq('tipo', 'fora_do_padrao').gte('criado_em', inicio)
  }
  if (item.consentExpiresAt && Date.parse(item.consentExpiresAt) - agora.getTime() < 15 * 86400000) {
    await avisar(db, uid, `consentimento:${cx.id}:${item.consentExpiresAt.slice(0, 10)}`, 'Autorização do banco vai vencer', `Renove o acesso ${NOMES[instituicao ?? ''] ? `do ${NOMES[instituicao ?? '']} ` : ''}em passport.pluggy.ai para os dados continuarem chegando.`)
  }
  const { error } = await db
    .from('conexoes_banco')
    .update({
      ...situacao,
      instituicao,
      erro: item.status === 'OUTDATED' ? 'A última leitura do banco falhou; os dados são da leitura anterior.' : null,
      atualizada_no_banco: corte,
      ultima_sync: agora.toISOString(),
      primeira_carga: false,
    })
    .eq('id', cx.id)
  falhar('conexão', error)
  return resumo
}

async function avisar(db: Cliente, user_id: string, chave: string, titulo: string, texto: string) {
  await db.from('avisos').upsert({ user_id, tipo: 'conexao', titulo, texto, chave }, { onConflict: 'user_id,chave', ignoreDuplicates: true })
}

async function acharConta(db: Cliente, uid: string, conexaoId: string, instituicao: string | null, ext: ContaPluggy, contas: Conta[]): Promise<Conta> {
  const cartao = ext.type === 'CREDIT'
  const poupanca = ext.subtype === 'SAVINGS_ACCOUNT'
  const tipo = cartao ? 'cartao' : poupanca ? 'outro' : 'corrente'
  const final = cartao ? (ext.number ?? '').replace(/\D/g, '').slice(-4) || null : null
  // Livre = ainda sem banco, ou ligada a uma conexão que não existe mais (o id mudou ao reautorizar).
  const livre = (k: Conta) => !k.externo_id || !k.conexao_id
  const daqui = (k: Conta) => k.instituicao === instituicao && k.tipo === tipo && livre(k)

  const achada =
    contas.find((k) => k.externo_id === ext.id) ??
    (cartao
      ? (contas.find((k) => daqui(k) && !!final && k.final_cartao === final) ?? contas.find((k) => daqui(k) && !k.final_cartao))
      : poupanca
        ? contas.find((k) => daqui(k) && !!k.externo_id)
        : contas.find(daqui))
  if (achada) {
    const dados = {
      ...(achada.externo_id !== ext.id ? { externo_id: ext.id } : {}),
      ...(achada.conexao_id !== conexaoId ? { conexao_id: conexaoId } : {}),
      ...(final && !achada.final_cartao ? { final_cartao: final } : {}),
    }
    if (Object.keys(dados).length) {
      const { error } = await db.from('contas').update(dados).eq('id', achada.id)
      falhar('conta', error)
      Object.assign(achada, dados)
    }
    return achada
  }

  const banco = NOMES[instituicao ?? ''] ?? instituicao ?? 'banco'
  // Se este cartão já aparece na Samsung Wallet e o usuário decidiu sobre ele, vale a mesma decisão.
  const naWallet = final ? contas.find((k) => k.instituicao === 'samsung_wallet' && k.final_cartao === final && k.decidida) : undefined
  const { data, error } = await db
    .from('contas')
    .insert({
      user_id: uid,
      nome: (cartao ? `Cartão ${banco}${final ? ` final ${final}` : ''}` : poupanca ? `Poupança ${banco}` : `Conta ${banco}`).slice(0, 80),
      tipo,
      instituicao,
      final_cartao: final,
      monitorada: naWallet?.monitorada ?? true,
      decidida: true,
      externo_id: ext.id,
      conexao_id: conexaoId,
    })
    .select(COLUNAS_CONTA)
    .single()
  falhar('conta', error)
  contas.push(data)
  return data
}

/** Foto do saldo no instante em que a Pluggy leu o banco. Não passa por cima de uma foto mais nova. */
async function gravarSaldo(db: Cliente, uid: string, conta_id: string, valor: number, corte: string) {
  const data = diaBR(corte)
  const { data: atual, error: eL } = await db.from('saldos').select('criado_em').eq('conta_id', conta_id).eq('data', data).maybeSingle()
  falhar('saldo', eL)
  if (atual && Date.parse(atual.criado_em) > Date.parse(corte)) return
  const { error } = await db
    .from('saldos')
    .upsert({ user_id: uid, conta_id, data, valor: Math.round(valor * 100) / 100, criado_em: corte }, { onConflict: 'conta_id,data' })
  falhar('saldo', error)
}

async function trazerFaturas(db: Cliente, pluggy: Pluggy, uid: string, conta: Conta, ext: ContaPluggy) {
  const faturas = await pluggy.faturas(ext.id)
  if (faturas.length) {
    const { error } = await db.from('faturas').upsert(
      faturas.map((f) => ({
        user_id: uid,
        conta_id: conta.id,
        externo_id: f.id,
        vencimento: f.dueDate.slice(0, 10),
        fechamento: f.billClosingDate?.slice(0, 10) ?? null,
        valor: f.totalAmount,
      })),
      { onConflict: 'conta_id,externo_id' },
    )
    falhar('faturas', error)
  }
  // Completa os dias do cartão só se o usuário ainda não informou.
  const ultima = [...faturas].sort((a, b) => (a.dueDate < b.dueDate ? 1 : -1))[0]
  const vence = ext.creditData?.balanceDueDate ?? ultima?.dueDate
  const fecha = ultima?.billClosingDate
  const dados = {
    ...(!conta.dia_vencimento && vence ? { dia_vencimento: Number(vence.slice(8, 10)) } : {}),
    ...(!conta.dia_fechamento && fecha ? { dia_fechamento: Number(fecha.slice(8, 10)) } : {}),
  }
  if (Object.keys(dados).length) {
    const { error } = await db.from('contas').update(dados).eq('id', conta.id)
    falhar('conta', error)
    Object.assign(conta, dados)
  }
}

async function trazerInvestimentos(db: Cliente, pluggy: Pluggy, uid: string, cx: Conexao, instituicao: string | null, contas: Conta[], corte: string) {
  const todos = await pluggy.investimentos(cx.item_id)
  const ativos = todos.filter((i) => i.status !== 'TOTAL_WITHDRAWAL' && (!i.currencyCode || i.currencyCode === 'BRL'))
  const externo = `investimentos:${cx.item_id}`
  let conta = contas.find((k) => k.externo_id === externo) ?? contas.find((k) => k.tipo === 'investimento' && k.instituicao === instituicao && !!k.externo_id && !k.conexao_id)
  if (!conta && ativos.length === 0) return
  if (!conta) {
    const { data, error } = await db
      .from('contas')
      .insert({
        user_id: uid,
        nome: `Investimentos ${NOMES[instituicao ?? ''] ?? instituicao ?? ''}`.trim(),
        tipo: 'investimento',
        instituicao,
        monitorada: true,
        decidida: true,
        externo_id: externo,
        conexao_id: cx.id,
      })
      .select(COLUNAS_CONTA)
      .single()
    falhar('conta', error)
    conta = data as Conta
    contas.push(conta)
  } else if (conta.externo_id !== externo || conta.conexao_id !== cx.id) {
    const { error } = await db.from('contas').update({ externo_id: externo, conexao_id: cx.id }).eq('id', conta.id)
    falhar('conta', error)
  }
  await gravarSaldo(db, uid, conta.id, ativos.reduce((s, i) => s + Number(i.balance ?? i.amount ?? 0), 0), corte)
}
