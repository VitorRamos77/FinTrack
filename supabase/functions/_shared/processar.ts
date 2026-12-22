// Transforma notificações cruas (notificacoes_brutas) em lançamentos (transacoes).
// Usado por receber-notificacoes (chave de serviço, logo na chegada) e por reprocessar-notificacoes
// (JWT do usuário, RLS). Sempre filtra por user_id explicitamente.
import { classificar, type Instituicao, type Lancamento } from './parser.ts'
import { categorizar, type CategoriaNome, type Regra } from './categorizar.ts'
import { diaBR } from './pluggy.ts'

// Cliente do supabase-js (tipado de leve para não amarrar versão).
// deno-lint-ignore no-explicit-any
type Cliente = { from: (tabela: string) => any }

type Conta = {
  id: string
  instituicao: string | null
  final_cartao: string | null
  tipo: string
  monitorada: boolean
}

type NotificacaoBruta = {
  id: number
  pacote: string
  titulo: string | null
  texto: string | null
  texto_grande: string | null
  postada_em: string
  status: string
}

export type Resumo = { lidas: number; lancamentos: number; ignoradas: number; erros: number; repetidas: number }

const JANELA_MS = 10 * 60 * 1000
const NOME_BANCO: Record<Instituicao, string> = { inter: 'Inter', bb: 'BB', samsung_wallet: 'Wallet' }

/** Quanta informação o lançamento tem (para decidir qual fica quando a compra chega repetida). */
function pontos(x: { estabelecimento?: string | null; final_cartao?: string | null; parcelas_total?: number | null; categoria_id?: string | null }) {
  return (x.estabelecimento ? 2 : 0) + (x.final_cartao ? 1 : 0) + (x.parcelas_total ? 1 : 0) + (x.categoria_id ? 1 : 0)
}

const textoDe = (n: { titulo?: string | null; texto?: string | null; texto_grande?: string | null } | null) =>
  n ? `${n.titulo ?? ''}|${n.texto ?? ''}|${n.texto_grande ?? ''}` : ''

export async function processarNotificacoes(
  db: Cliente,
  userId: string,
  opcoes: { status?: string[]; ids?: number[]; limite?: number } = {},
): Promise<Resumo> {
  const resumo: Resumo = { lidas: 0, lancamentos: 0, ignoradas: 0, erros: 0, repetidas: 0 }

  let q = db
    .from('notificacoes_brutas')
    .select('id, pacote, titulo, texto, texto_grande, postada_em, status')
    .eq('user_id', userId)
    .order('postada_em', { ascending: true })
    .limit(opcoes.limite ?? 200)
  if (opcoes.status?.length) q = q.in('status', opcoes.status)
  if (opcoes.ids?.length) q = q.in('id', opcoes.ids)
  const { data: notifs, error: eN } = await q
  if (eN) throw new Error(`notificações: ${eN.message}`)
  if (!notifs?.length) return resumo

  const [rc, rk, rr] = await Promise.all([
    db.from('contas').select('id, instituicao, final_cartao, tipo, monitorada').eq('user_id', userId),
    db.from('categorias').select('id, nome').eq('user_id', userId),
    db.from('regras_categoria').select('padrao, categoria_id').eq('user_id', userId),
  ])
  for (const r of [rc, rk, rr]) if (r.error) throw new Error(r.error.message)
  const contas: Conta[] = rc.data ?? []
  const categorias: CategoriaNome[] = rk.data ?? []
  const regras: Regra[] = rr.data ?? []

  async function marcar(id: number, status: string, motivo: string | null) {
    await db
      .from('notificacoes_brutas')
      .update({ status, motivo, processada_em: new Date().toISOString() })
      .eq('id', id)
      .eq('user_id', userId)
  }

  async function contaPara(l: Lancamento): Promise<Conta> {
    const inst = l.instituicao
    const final = l.final_cartao ?? null
    const tipo = final || l.movimento === 'compra' || l.movimento === 'estorno' ? 'cartao' : 'corrente'
    const achada = final
      ? contas.find((c) => c.instituicao === inst && c.final_cartao === final)
      : contas.find((c) => c.instituicao === inst && !c.final_cartao && c.tipo === tipo)
    if (achada) return achada

    const wallet = inst === 'samsung_wallet'
    let nome: string
    if (wallet) nome = `${l.nome_cartao ?? 'Cartão da Wallet'}${final ? ` final ${final}` : ' (sem final)'}`
    else if (final) nome = `Cartão ${NOME_BANCO[inst]} final ${final}`
    else nome = tipo === 'cartao' ? `Cartão ${NOME_BANCO[inst]}` : inst === 'bb' ? 'Conta Banco do Brasil' : 'Conta Inter'

    const nova = {
      user_id: userId,
      nome: nome.slice(0, 80),
      tipo,
      instituicao: inst,
      final_cartao: final,
      // Wallet: o usuário só quer alguns cartões. Cartão novo começa desligado e "a decidir".
      monitorada: !wallet,
      decidida: !wallet,
    }
    const { data, error } = await db.from('contas').insert(nova).select('id, instituicao, final_cartao, tipo, monitorada').single()
    if (error) throw new Error(`conta: ${error.message}`)
    contas.push(data)
    return data
  }

  for (const n of notifs as NotificacaoBruta[]) {
    resumo.lidas++
    try {
      const r = classificar(n)
      if (!r.ok) {
        await marcar(n.id, r.status, r.motivo)
        if (r.status === 'erro') resumo.erros++
        else resumo.ignoradas++
        continue
      }
      const l = r.lancamento
      const conta = await contaPara(l)
      const categoria_id = categorizar(l, regras, categorias)
      const campos = {
        conta_id: conta.id,
        data: l.data,
        valor: l.valor,
        tipo: l.tipo,
        descricao: l.descricao,
        estabelecimento: l.estabelecimento,
        parcela_atual: l.parcela_atual ?? null,
        parcelas_total: l.parcelas_total ?? null,
      }

      // Reprocessando uma notificação que já tinha lançamento: atualiza sem perder a categoria escolhida.
      const { data: existente } = await db
        .from('transacoes')
        .select('id, categoria_id, externo_id')
        .eq('user_id', userId)
        .eq('notificacao_id', n.id)
        .maybeSingle()
      if (existente?.externo_id) {
        // O banco já confirmou esta linha: valor e conta dele valem mais que os da notificação.
        await marcar(n.id, 'processada', null)
        continue
      }
      if (existente) {
        await db
          .from('transacoes')
          .update({ ...campos, ...(existente.categoria_id ? {} : { categoria_id }) })
          .eq('id', existente.id)
        await marcar(n.id, 'processada', null)
        resumo.lancamentos++
        continue
      }

      // O Open Finance já trouxe esta movimentação (celular ficou sem internet, por exemplo):
      // a notificação só se junta a ela. Com cartões de finais diferentes, não é a mesma.
      const { data: doBanco } = await db
        .from('transacoes')
        .select('id, data, conta:contas(instituicao, final_cartao)')
        .eq('user_id', userId)
        .eq('origem', 'importacao')
        .eq('valor', l.valor)
        .is('notificacao_id', null)
        .gte('data', new Date(new Date(l.data).getTime() - 86400000).toISOString())
        .lte('data', new Date(new Date(l.data).getTime() + 5 * 86400000).toISOString())
      type DoBanco = { id: string; data: string; conta: { instituicao: string | null; final_cartao: string | null } | null }
      const jaVeio = ((doBanco ?? []) as DoBanco[])
        .filter((b) => {
          if (diaBR(b.data) < diaBR(l.data)) return false
          if (l.instituicao !== 'samsung_wallet' && b.conta?.instituicao !== l.instituicao) return false
          return !l.final_cartao || !b.conta?.final_cartao || l.final_cartao === b.conta.final_cartao
        })
        .sort((a, b) => (a.data < b.data ? -1 : 1))[0]
      if (jaVeio) {
        await db.from('transacoes').update({ notificacao_id: n.id }).eq('id', jaVeio.id)
        await marcar(n.id, 'processada', 'já tinha vindo do banco')
        resumo.repetidas++
        continue
      }

      // Mesma compra por outra fonte (Wallet x app do banco): mesmo valor em até 10 minutos.
      const t = new Date(l.data).getTime()
      const { data: candidatos } = await db
        .from('transacoes')
        .select('id, data, estabelecimento, parcelas_total, categoria_id, externo_id, conta:contas(monitorada, final_cartao), notificacao:notificacoes_brutas(pacote, titulo, texto, texto_grande)')
        .eq('user_id', userId)
        .eq('origem', 'notificacao')
        .eq('valor', l.valor)
        .is('duplicada_de', null)
        .gte('data', new Date(t - JANELA_MS).toISOString())
        .lte('data', new Date(t + JANELA_MS).toISOString())
      type Cand = {
        id: string
        data: string
        estabelecimento: string | null
        parcelas_total: number | null
        categoria_id: string | null
        externo_id?: string | null
        conta: { monitorada: boolean; final_cartao: string | null } | null
        notificacao: { pacote: string; titulo: string | null; texto: string | null; texto_grande: string | null } | null
      }
      const repetido = ((candidatos ?? []) as Cand[])
        .filter((c) => c.notificacao && (c.notificacao.pacote !== n.pacote || textoDe(c.notificacao) === textoDe(n)))
        .sort((a, b) => Math.abs(new Date(a.data).getTime() - t) - Math.abs(new Date(b.data).getTime() - t))[0]

      const monitorada = conta.monitorada
      let ganha = true
      if (repetido) {
        const candMon = repetido.conta?.monitorada ?? true
        const pNovo = pontos({ ...l, categoria_id })
        const pVelho = pontos({ ...repetido, final_cartao: repetido.conta?.final_cartao })
        // Linha já confirmada pelo banco nunca perde.
        ganha = !repetido.externo_id && ((monitorada && !candMon) || (monitorada === candMon && pNovo > pVelho))
      }

      const { data: criada, error: eT } = await db
        .from('transacoes')
        .insert({
          ...campos,
          user_id: userId,
          categoria_id,
          notificacao_id: n.id,
          origem: 'notificacao',
          ignorada: !monitorada || (!!repetido && !ganha),
          duplicada_de: repetido && !ganha ? repetido.id : null,
        })
        .select('id')
        .single()
      if (eT) {
        if (eT.code === '23505') {
          // Outra chamada já processou esta notificação.
          await marcar(n.id, 'processada', null)
          continue
        }
        throw new Error(eT.message)
      }

      if (repetido) {
        resumo.repetidas++
        if (ganha) {
          await db.from('transacoes').update({ ignorada: true, duplicada_de: criada.id }).eq('id', repetido.id)
          await db.from('transacoes').update({ duplicada_de: criada.id }).eq('user_id', userId).eq('duplicada_de', repetido.id)
        }
      }
      await marcar(n.id, 'processada', repetido && !ganha ? 'repetida de outra fonte' : monitorada ? null : 'cartão não monitorado')
      resumo.lancamentos++
    } catch (e) {
      resumo.erros++
      await marcar(n.id, 'erro', `falha ao processar: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300))
    }
  }
  return resumo
}
