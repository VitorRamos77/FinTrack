// node --test supabase/functions/_shared/sincronizar.test.ts
// Pluggy e banco falsos, com dados inventados.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { categoriaPorPalavra } from './categorizar.ts'
import { sincronizarConexao, type Conexao } from './sincronizar.ts'
import { traduzir, type ContaPluggy, type Pluggy, type TransacaoPluggy } from './pluggy.ts'

type Linha = Record<string, any>
type Tabelas = Record<string, Linha[]>
const U = 'u1'
const AGORA = new Date('2026-12-22T12:00:00.000Z')
const CORTE = '2026-12-22T09:00:00.000Z'

function bancoFalso(t: Tabelas) {
  let seq = 0
  return {
    from(tabela: string) {
      const filtros: ((l: Linha) => boolean)[] = []
      let op = 'select'
      let dados: any = null
      let opc: any = {}
      let faixa: [number, number] = [0, 999]
      const b: any = {
        select: () => b,
        order: () => b,
        eq: (c: string, v: any) => (filtros.push((l) => l[c] === v), b),
        in: (c: string, v: any[]) => (filtros.push((l) => v.includes(l[c])), b),
        gte: (c: string, v: string) => (filtros.push((l) => String(l[c]) >= v), b),
        range: (x: number, y: number) => ((faixa = [x, y]), b),
        insert: (d: any) => ((op = 'insert'), (dados = d), b),
        update: (d: any) => ((op = 'update'), (dados = d), b),
        upsert: (d: any, o: any) => ((op = 'upsert'), (dados = d), (opc = o), b),
        rodar() {
          const ls = (t[tabela] ??= [])
          const novo = (d: Linha) => {
            const n = { id: `${tabela}-${++seq}`, ...(tabela === 'transacoes' ? { duplicada_de: null, externo_ausente: false, notificacao_id: null } : {}), ...d }
            ls.push(n)
            return n
          }
          if (op === 'insert') return { data: [novo(dados)], error: null }
          if (op === 'upsert') {
            const cs = opc.onConflict.split(',')
            for (const d of [dados].flat()) {
              const e = ls.find((l) => cs.every((c: string) => l[c] === d[c]))
              if (!e) novo(d)
              else if (!opc.ignoreDuplicates) Object.assign(e, d)
            }
            return { data: null, error: null }
          }
          const achadas = ls.filter((l) => filtros.every((f) => f(l)))
          if (op === 'update') achadas.forEach((l) => Object.assign(l, dados))
          return { data: achadas.slice(faixa[0], faixa[1] + 1).map((l) => ({ ...l })), error: null }
        },
        single: async () => ({ data: b.rodar().data[0] ?? null, error: null }),
        maybeSingle: async () => ({ data: b.rodar().data[0] ?? null, error: null }),
        then: (ok: any, no: any) => Promise.resolve(b.rodar()).then(ok, no),
      }
      return b
    },
  }
}

const CARTAO: ContaPluggy = { id: 'pc', type: 'CREDIT', subtype: 'CREDIT_CARD', number: '1234', balance: 500, currencyCode: 'BRL', taxNumber: '111.222.333-44', creditData: {} }
const CORRENTE: ContaPluggy = { id: 'pb', type: 'BANK', subtype: 'CHECKING_ACCOUNT', number: '1-2', balance: 1000, currencyCode: 'BRL', taxNumber: '111.222.333-44', bankData: { transferNumber: '077/0001/1-2' } }
const compra = (id: string, dia: string, amount: number, description: string, mais: Partial<TransacaoPluggy> = {}): TransacaoPluggy => ({
  id, date: `${dia}T00:00:00.000Z`, amount, description, type: amount > 0 ? 'DEBIT' : 'CREDIT', status: 'POSTED', currencyCode: 'BRL', ...mais,
})
const conta = (id: string, dia: string, amount: number, description: string, mais: Partial<TransacaoPluggy> = {}) =>
  compra(id, dia, amount, description, { type: amount < 0 ? 'DEBIT' : 'CREDIT', ...mais })

function cenario(tx: { pc?: TransacaoPluggy[]; pb?: TransacaoPluggy[] }, extra: Partial<Pluggy> = {}) {
  const t: Tabelas = {
    contas: [],
    categorias: ['Delivery', 'Mercado', 'Outras receitas', 'Transferência entre contas', 'Alimentação'].map((nome) => ({ id: nome, nome, user_id: U })),
    regras_categoria: [],
    transacoes: [],
    saldos: [],
    faturas: [],
    avisos: [],
    conexoes_banco: [{ id: 'cx', user_id: U, item_id: 'item', instituicao: null, primeira_carga: true }],
  }
  const pluggy: Pluggy = {
    itens: async () => null,
    item: async () => ({ id: 'item', status: 'UPDATED', executionStatus: 'SUCCESS', lastUpdatedAt: CORTE }),
    contas: async () => [CORRENTE, CARTAO],
    transacoes: async (id) => (id === 'pc' ? tx.pc : tx.pb) ?? [],
    faturas: async () => [],
    investimentos: async () => [],
    ...extra,
  }
  const rodar = () => sincronizarConexao(bancoFalso(t), pluggy, t.conexoes_banco[0] as Conexao, AGORA)
  return { t, tx, rodar }
}
const notificada = (id: string, conta_id: string, data: string, valor: number, estabelecimento: string, mais: Linha = {}): Linha => ({
  id, user_id: U, conta_id, data, valor, estabelecimento, tipo: 'despesa', origem: 'notificacao', categoria_id: null, ignorada: false,
  duplicada_de: null, externo_id: null, externo_valor: null, externo_ausente: false, parcela_atual: null, parcelas_total: null, ...mais,
})
const contaApp = (id: string, instituicao: string, tipo: string, final: string | null, monitorada = true): Linha => ({
  id, user_id: U, nome: id, instituicao, tipo, final_cartao: final, monitorada, decidida: true, externo_id: null, conexao_id: null, dia_fechamento: null, dia_vencimento: null,
})

test('primeira carga: cria contas, saldo, categorias e não duplica ao repetir', async () => {
  const { t, rodar } = cenario(
    {
      pc: [compra('a', '2026-12-20', 42.9, 'IFD*IFOOD'), compra('pg', '2026-12-10', -300, 'Pagamento recebido', { operationType: 'PAGAMENTO_FATURA' })],
      pb: [conta('b', '2026-12-19', -80, 'PIX ENVIADO', { operationType: 'PIX', paymentData: { receiver: { name: 'Fulano Teste' } } })],
    },
    {
      faturas: async () => [{ id: 'f1', dueDate: '2026-12-15T00:00:00.000Z', billClosingDate: '2026-12-08T00:00:00.000Z', totalAmount: 300 }],
      investimentos: async () => [{ id: 'i', balance: 250, status: 'ACTIVE' }, { id: 'j', balance: 99, status: 'TOTAL_WITHDRAWAL' }],
    },
  )
  const r = await rodar()
  assert.equal(r.novas, 3)
  assert.deepEqual(t.contas.map((c) => c.nome), ['Conta Inter', 'Cartão Inter final 1234', 'Investimentos Inter'])
  assert.deepEqual(t.saldos.map((s) => s.valor), [1000, -500, 250])
  assert.equal(t.saldos[0].criado_em, CORTE)
  assert.equal(t.contas[1].dia_vencimento, 15)
  assert.equal(t.contas[1].dia_fechamento, 8)
  const [pix, pg, ifood] = ['b', 'pg', 'a'].map((id) => t.transacoes.find((x) => x.externo_id === id)!)
  assert.equal(ifood.valor, -42.9)
  assert.equal(ifood.categoria_id, 'Delivery')
  assert.equal(pg.tipo, 'transferencia')
  assert.equal(pg.valor, 300)
  assert.equal(pix.estabelecimento, 'FULANO TESTE')
  assert.equal(t.conexoes_banco[0].primeira_carga, false)
  const r2 = await rodar()
  assert.deepEqual([r2.novas, r2.juntadas, r2.ausentes, t.transacoes.length, t.contas.length, t.saldos.length], [0, 0, 0, 3, 3, 3])
})

test('junta com a notificação e mantém a categoria escolhida', async () => {
  const { t, rodar } = cenario({ pc: [compra('a', '2026-12-21', 50, 'PADARIA TESTE'), compra('b', '2026-12-22', 50, 'PADARIA TESTE')] })
  t.contas.push(contaApp('k', 'inter', 'cartao', '1234'))
  t.transacoes.push(notificada('n', 'k', '2026-12-20T23:00:00.000Z', -50, 'PADARIA TESTE', { categoria_id: 'Mercado' }))
  const r = await rodar()
  assert.deepEqual([r.juntadas, r.novas, t.transacoes.length], [1, 1, 2])
  assert.equal(t.transacoes[0].externo_id, 'a') // a mais próxima
  assert.equal(t.transacoes[0].categoria_id, 'Mercado')
  assert.equal(t.transacoes[0].data, '2026-12-20T23:00:00.000Z')
})

test('compra parcelada: a notificação com o total vira a 1ª parcela', async () => {
  const p = (id: string, dia: string, n: number) =>
    compra(id, dia, 33.33, 'LOJA X', { creditCardMetadata: { installmentNumber: n, totalInstallments: 3 } })
  const { t, rodar } = cenario({ pc: [p('p1', '2026-12-20', 1), p('p2', '2027-01-20', 2)] })
  t.contas.push(contaApp('k', 'inter', 'cartao', '1234'))
  t.transacoes.push(notificada('n', 'k', '2026-12-20T18:00:00.000Z', -100, 'LOJA X', { parcelas_total: 3 }))
  await rodar()
  assert.equal(t.transacoes.length, 1) // a parcela futura não entra ainda
  assert.equal(t.transacoes[0].valor, -33.33)
  assert.equal(t.transacoes[0].parcela_atual, 1)
})

test('cartão da Wallet: respeita a decisão e não conta em dobro', async () => {
  const desligado = cenario({ pc: [compra('a', '2026-12-20', 70, 'LOJA Y')] })
  desligado.t.contas.push(contaApp('w', 'samsung_wallet', 'cartao', '1234', false))
  await desligado.rodar()
  assert.equal(desligado.t.contas.find((c) => c.externo_id === 'pc')!.monitorada, false)
  assert.equal(desligado.t.transacoes[0].ignorada, true)

  const outro = cenario({ pc: [compra('a', '2026-12-20', 70, 'LOJA Y')] })
  outro.t.contas.push(contaApp('w', 'samsung_wallet', 'cartao', '9999'))
  outro.t.transacoes.push(notificada('n', 'w', '2026-12-20T18:00:00.000Z', -70, 'POSTO Z'))
  await outro.rodar()
  assert.equal(outro.t.transacoes.length, 2) // finais e nomes diferentes: duas compras
})

test('id trocado no fechamento da fatura religa; o que some sai dos totais e pode voltar', async () => {
  const c = cenario({ pc: [compra('a', '2026-12-18', 90, 'MERCADO SOL'), compra('b', '2026-12-17', 15, 'BAR DOIS')] })
  await c.rodar()
  c.t.transacoes.find((x) => x.externo_id === 'a')!.categoria_id = 'Alimentação'
  c.tx.pc = [compra('a2', '2026-12-19', 90, 'MERCADO SOL')]
  const r = await c.rodar()
  assert.deepEqual([r.religadas, r.novas, r.ausentes, c.t.transacoes.length], [1, 0, 1, 2])
  assert.equal(c.t.transacoes.find((x) => x.externo_id === 'a2')!.categoria_id, 'Alimentação')
  assert.equal(c.t.transacoes.find((x) => x.externo_id === 'b')!.ignorada, true)
  c.tx.pc.push(compra('b', '2026-12-17', 15, 'BAR DOIS'))
  await c.rodar()
  assert.equal(c.t.transacoes.find((x) => x.externo_id === 'b')!.ignorada, false)
})

test('edição do usuário e "ignorar" sobrevivem à sincronização', async () => {
  const c = cenario({ pc: [compra('a', '2026-12-18', 90, 'MERCADO SOL')] })
  await c.rodar()
  Object.assign(c.t.transacoes[0], { valor: -45, ignorada: true })
  await c.rodar()
  assert.equal(c.t.transacoes[0].valor, -45)
  assert.equal(c.t.transacoes[0].ignorada, true)
})

test('autorização vencida: avisa e não mexe nos lançamentos', async () => {
  const c = cenario({ pc: [compra('a', '2026-12-18', 90, 'MERCADO SOL')] })
  await c.rodar()
  const d = cenario({}, { item: async () => ({ id: 'item', status: 'LOGIN_ERROR' }) })
  await assert.rejects(d.rodar(), /autoriza/)
  assert.equal(d.t.avisos.length, 1)
})

test('tradução: tipos de movimento', () => {
  const tr = (t: TransacaoPluggy, c = CORRENTE) => traduzir(t, c, CORTE)
  assert.equal(tr(conta('1', '2026-12-20', -500, 'PIX ENVIADO', { operationType: 'PIX', paymentData: { receiver: { name: 'Eu', documentNumber: { value: '111.222.333-44' } } } }))!.tipo, 'transferencia')
  assert.equal(tr(conta('2', '2026-12-20', -500, 'PAGAMENTO FATURA INTER'))!.tipo, 'transferencia')
  assert.equal(tr(conta('3', '2026-12-20', -500, 'APLICACAO CDB'))!.tipo, 'transferencia')
  assert.equal(tr(conta('4', '2026-12-20', 3, 'RENDIMENTO CDB'))!.tipo, 'receita')
  assert.equal(tr(conta('5', '2026-12-20', 3000, 'SALARIO'))!.tipo, 'receita')
  const est = tr(compra('6', '2026-12-20', -20, 'LOJA X', { operationType: 'ESTORNO' }), CARTAO)!
  assert.deepEqual([est.tipo, est.valor], ['despesa', 20])
  assert.equal(tr(compra('7', '2026-12-25', 20, 'LOJA X'), CARTAO), null) // futura
  // Data sem hora não volta um dia por causa do fuso; e nunca passa do instante da leitura.
  assert.equal(tr(compra('8', '2026-12-20', 20, 'LOJA X'), CARTAO)!.dia, '2026-12-20')
  assert.equal(tr(compra('9', '2026-12-22', 20, 'LOJA X'), CARTAO)!.data, CORTE)
  assert.equal(tr(compra('10', '2026-12-20', 10, 'LOJA', { currencyCode: 'USD', amountInAccountCurrency: 55 }), CARTAO)!.valor, -55)
})

test('nomes do banco: tira "compra com cartão", data e cidade cortada', () => {
  const nome = (d: string, v = -10) => traduzir(conta('n', '2026-12-10', v, d), CORRENTE, CORTE)?.estabelecimento
  assert.equal(nome('Compra com Cartão 09/12 15:14 LOJA AZUL'), 'LOJA AZUL')
  assert.equal(nome('Compra no Debito - LOJA AZUL RIO DE JANEIR BRA'), 'LOJA AZUL')
  assert.equal(nome('Pix - Enviado 09/12 18:18 FULANO DE TAL'), 'FULANO DE TAL')
  assert.equal(nome('Pix recebido - FULANO DE TAL', 10), 'FULANO DE TAL')
  assert.equal(nome('Pix-Recebimento Devolvido 09/12 11:27 FULANO DE TAL'), 'FULANO DE TAL')
  assert.equal(nome('COMPRA CERTA MOVEIS'), 'COMPRA CERTA MOVEIS')
})

test('corretora do banco não é gasto; imposto é; provento é receita', () => {
  const tipo = (d: string, v: number, mais = {}) => traduzir(conta('n', '2026-12-10', v, d, mais), CORRENTE, CORTE)?.tipo
  assert.equal(tipo('Deb Liquidacao Coe - Ouro Com Capital Protegido', -1000), 'transferencia')
  assert.equal(tipo('Debito Online TD - Prot. Prefixado Com Juros Semestrais', -400), 'transferencia')
  assert.equal(tipo('Aplicacao - Fundo Dividendos FIA', -500), 'transferencia')
  assert.equal(tipo('Estorno - Déb. B3 - Combo Investimento', 190), 'transferencia')
  assert.equal(tipo('Imposto - IR/IOF - Tesouro Direto', -1), 'despesa')
  assert.equal(tipo('Crédito Evento B3 - Prov Rendimento 10 XXXX11', 9), 'receita')
  assert.equal(tipo('Crédito Tesouro Direto - Prov Juros TD', 30), 'receita')
  assert.equal(tipo('Pix-Envio Devolvido 09/12 15:22 FULANO', 30), 'despesa')
  assert.equal(tipo('Compra com Cartão 09/12 15:14 BAR B3', -30), 'despesa')
})

test('carga completa refaz nome e preenche categoria, sem trocar a escolhida', async () => {
  const { t, rodar } = cenario({ pb: [conta('a', '2026-12-10', -20, 'SUPERMERCADO SOL'), conta('b', '2026-12-11', -30, 'SUPERMERCADO LUA')] })
  await rodar()
  const [a, b] = ['a', 'b'].map((id) => t.transacoes.find((l) => l.externo_id === id)!)
  Object.assign(a, { categoria_id: null, estabelecimento: 'VELHO', tipo: 'receita' })
  b.categoria_id = 'Delivery'
  t.conexoes_banco[0].primeira_carga = true
  await rodar()
  assert.deepEqual([a.categoria_id, a.estabelecimento, a.tipo], ['Mercado', 'SUPERMERCADO SOL', 'despesa'])
  assert.equal(b.categoria_id, 'Delivery')
  assert.equal(t.transacoes.length, 2)
})

test('palavras que enganam: IMPOSTO não é posto, Mercado Pago não é mercado', () => {
  assert.equal(categoriaPorPalavra('IMPOSTO - IR/IOF'), 'Impostos e taxas')
  assert.equal(categoriaPorPalavra('AUTO POSTO SOL'), 'Combustível')
  assert.equal(categoriaPorPalavra('MERCADO PAGO INSTITUICAO DE PAGAMENTO'), null)
  assert.equal(categoriaPorPalavra('MERCADO SOL'), 'Mercado')
})
