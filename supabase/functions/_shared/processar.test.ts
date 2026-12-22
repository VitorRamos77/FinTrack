// node --test supabase/functions/_shared/processar.test.ts
// Testa o fluxo notificação -> conta -> lançamento -> categoria -> repetida, com um banco falso em memória.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { processarNotificacoes } from './processar.ts'

type Linha = Record<string, unknown>
type Tabelas = Record<string, Linha[]>

/** Imitação mínima do query builder do supabase-js (só o que processar.ts usa). */
function bancoFalso(t: Tabelas) {
  let seq = 0
  const embutir = (tabela: string, l: Linha): Linha => {
    if (tabela !== 'transacoes') return l
    return {
      ...l,
      conta: t.contas.find((c) => c.id === l.conta_id) ?? null,
      notificacao: t.notificacoes_brutas.find((n) => n.id === l.notificacao_id) ?? null,
    }
  }
  return {
    from(tabela: string) {
      const filtros: ((l: Linha) => boolean)[] = []
      let op: 'select' | 'insert' | 'update' = 'select'
      let dados: Linha | null = null
      let lim = Infinity
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), b),
        in: (c: string, vs: unknown[]) => (filtros.push((l) => vs.includes(l[c])), b),
        is: (c: string, v: unknown) => (filtros.push((l) => (l[c] ?? null) === v), b),
        gte: (c: string, v: string) => (filtros.push((l) => String(l[c]) >= v), b),
        lte: (c: string, v: string) => (filtros.push((l) => String(l[c]) <= v), b),
        order: () => b,
        limit: (n: number) => ((lim = n), b),
        insert: (d: Linha) => ((op = 'insert'), (dados = d), b),
        update: (d: Linha) => ((op = 'update'), (dados = d), b),
        executar() {
          const linhas = (t[tabela] ??= [])
          if (op === 'insert') {
            if (tabela === 'transacoes' && linhas.some((x) => x.notificacao_id === dados!.notificacao_id && x.notificacao_id != null))
              return { data: null, error: { code: '23505', message: 'duplicada' } }
            const nova = { id: `${tabela}-${++seq}`, ...dados }
            linhas.push(nova)
            return { data: [nova], error: null }
          }
          const achadas = linhas.filter((l) => filtros.every((f) => f(l))).slice(0, lim)
          if (op === 'update') achadas.forEach((l) => Object.assign(l, dados))
          return { data: achadas.map((l) => embutir(tabela, l)), error: null }
        },
        single: async () => {
          const r = b.executar()
          return { data: r.data?.[0] ?? null, error: r.error }
        },
        maybeSingle: async () => b.single(),
        then: (ok: (r: unknown) => unknown, falha?: (e: unknown) => unknown) => Promise.resolve(b.executar()).then(ok, falha),
      }
      return b
    },
  }
}

const U = 'usuario-1'
const base = (): Tabelas => ({
  contas: [],
  categorias: ['Delivery', 'Mercado', 'Outras receitas', 'Transferência entre contas'].map((nome, i) => ({ id: `cat${i}`, nome, user_id: U })),
  regras_categoria: [{ padrao: 'PADARIA DO ZE', categoria_id: 'cat1', user_id: U }],
  transacoes: [],
  notificacoes_brutas: [],
})
let nid = 0
const notif = (pacote: string, titulo: string, texto: string, postada_em: string) => ({
  id: ++nid,
  user_id: U,
  pacote,
  titulo,
  texto,
  texto_grande: null,
  postada_em,
  status: 'nova',
})

test('cria conta, lançamento categorizado e marca status', async () => {
  const t = base()
  t.notificacoes_brutas.push(
    notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada de R$ 42,90 em IFOOD no cartão final 1234', '2026-12-20T12:00:00.000Z'),
    notif('br.com.intermedium', 'Código', 'Seu código de segurança é 123456', '2026-12-20T12:01:00.000Z'),
    notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada no cartão final 1234', '2026-12-20T12:02:00.000Z'),
    notif('br.com.bb.android', 'BB', 'Compra no cartão final 9999 em PADARIA DO ZE no valor de R$ 10,00', '2026-12-20T13:00:00.000Z'),
  )
  const r = await processarNotificacoes(bancoFalso(t), U, { status: ['nova'] })
  assert.deepEqual(r, { lidas: 4, lancamentos: 2, ignoradas: 1, erros: 1, repetidas: 0 })
  assert.deepEqual(t.notificacoes_brutas.map((n) => n.status), ['processada', 'ignorada', 'erro', 'processada'])
  assert.equal(t.contas.length, 2)
  assert.equal(t.contas[0].nome, 'Cartão Inter final 1234')
  assert.equal(t.contas[0].monitorada, true)
  const [a, b] = t.transacoes
  assert.equal(a.valor, -42.9)
  assert.equal(a.categoria_id, 'cat0')
  assert.equal(a.ignorada, false)
  assert.equal(a.origem, 'notificacao')
  assert.equal(b.categoria_id, 'cat1') // regra do usuário
})

test('cartão novo da Wallet nasce desligado e o lançamento fica ignorado', async () => {
  const t = base()
  t.notificacoes_brutas.push(notif('com.samsung.android.spay', 'SUPERMERCADO TATICO', 'R$ 87,35 com Nubank Visa •••• 5678', '2026-12-20T12:00:00.000Z'))
  await processarNotificacoes(bancoFalso(t), U)
  assert.equal(t.contas[0].monitorada, false)
  assert.equal(t.contas[0].decidida, false)
  assert.equal(t.contas[0].nome, 'Nubank Visa final 5678')
  assert.equal(t.transacoes[0].ignorada, true)
  assert.equal(t.transacoes[0].categoria_id, 'cat1')
})

test('mesma compra pela Wallet e pelo banco: fica só uma', async () => {
  const t = base()
  t.contas.push({ id: 'w1', user_id: U, instituicao: 'samsung_wallet', final_cartao: '1234', tipo: 'cartao', monitorada: true })
  t.notificacoes_brutas.push(
    notif('com.samsung.android.spay', 'Samsung Wallet', 'R$ 42,90 com Inter Mastercard •••• 1234', '2026-12-20T12:00:00.000Z'),
    notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada de R$ 42,90 em IFOOD no cartão final 1234', '2026-12-20T12:03:00.000Z'),
    notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada de R$ 42,90 em IFOOD no cartão final 1234', '2026-12-20T13:00:00.000Z'),
  )
  const r = await processarNotificacoes(bancoFalso(t), U)
  assert.equal(r.repetidas, 1)
  const [wallet, inter, outra] = t.transacoes
  // A do Inter tem estabelecimento: ela fica; a da Wallet vira repetida.
  assert.equal(wallet.ignorada, true)
  assert.equal(wallet.duplicada_de, inter.id)
  assert.equal(inter.ignorada, false)
  assert.equal(inter.duplicada_de, null)
  // Uma hora depois é outra compra.
  assert.equal(outra.ignorada, false)
})

test('compra repetida chegando depois, com menos informação, nasce ignorada', async () => {
  const t = base()
  t.contas.push({ id: 'w1', user_id: U, instituicao: 'samsung_wallet', final_cartao: '1234', tipo: 'cartao', monitorada: true })
  t.notificacoes_brutas.push(
    notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada de R$ 15,00 em PADARIA DO ZE no cartão final 1234', '2026-12-20T12:00:00.000Z'),
    notif('com.samsung.android.spay', 'Samsung Wallet', 'R$ 15,00 com Inter Mastercard •••• 1234', '2026-12-20T12:01:00.000Z'),
  )
  await processarNotificacoes(bancoFalso(t), U)
  const [inter, wallet] = t.transacoes
  assert.equal(inter.ignorada, false)
  assert.equal(wallet.ignorada, true)
  assert.equal(wallet.duplicada_de, inter.id)
  assert.equal(t.notificacoes_brutas[1].motivo, 'repetida de outra fonte')
})

test('reprocessar atualiza o lançamento existente sem trocar a categoria escolhida', async () => {
  const t = base()
  const n = notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada de R$ 42,90 em IFOOD no cartão final 1234', '2026-12-20T12:00:00.000Z')
  t.notificacoes_brutas.push(n)
  const db = bancoFalso(t)
  await processarNotificacoes(db, U)
  t.transacoes[0].categoria_id = 'cat1'
  const r = await processarNotificacoes(db, U, { ids: [n.id] })
  assert.equal(r.lancamentos, 1)
  assert.equal(t.transacoes.length, 1)
  assert.equal(t.transacoes[0].categoria_id, 'cat1')
})

test('notificação atrasada se junta ao lançamento que o banco já trouxe', async () => {
  const t = base()
  t.contas.push({ id: 'c1', user_id: U, instituicao: 'inter', final_cartao: '1234', tipo: 'cartao', monitorada: true })
  t.transacoes.push({ id: 'imp', user_id: U, conta_id: 'c1', origem: 'importacao', externo_id: 'p1', valor: -42.9, data: '2026-12-20T15:00:00.000Z', categoria_id: 'cat0' })
  t.notificacoes_brutas.push(
    notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada de R$ 42,90 em IFOOD no cartão final 1234', '2026-12-20T12:00:00.000Z'),
    // Mesmo valor no dia seguinte é outra compra.
    notif('br.com.intermedium', 'Compra aprovada', 'Compra aprovada de R$ 42,90 em IFOOD no cartão final 1234', '2026-12-21T12:00:00.000Z'),
  )
  await processarNotificacoes(bancoFalso(t), U)
  assert.equal(t.transacoes.length, 2)
  assert.ok(t.transacoes[0].notificacao_id)
  assert.equal(t.transacoes[1].origem, 'notificacao')
})
