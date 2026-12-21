// node --test supabase/functions/_shared/parser.test.ts
// Exemplos plausíveis (sem amostras reais ainda). Quando chegarem notificações reais,
// copie o texto anonimizado para cá e ajuste o parser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classificar, lerValorBR, normalizarEstabelecimento, parseNotificacao, type NotificacaoEntrada } from './parser.ts'
import { categoriaPorPalavra, categorizar, regraQueBate } from './categorizar.ts'

const INTER = 'br.com.intermedium'
const BB = 'br.com.bb.android'
const WALLET = 'com.samsung.android.spay'
const quando = '2026-12-20T15:30:00.000Z'

const n = (pacote: string, titulo: string | null, texto: string, texto_grande: string | null = null): NotificacaoEntrada => ({
  pacote,
  titulo,
  texto,
  texto_grande,
  postada_em: quando,
})

function lanc(x: NotificacaoEntrada) {
  const r = parseNotificacao(x)
  assert.ok(r, `deveria ler: ${x.titulo} | ${x.texto}`)
  return r
}

test('valores no formato brasileiro', () => {
  assert.equal(lerValorBR('1.234,56'), 1234.56)
  assert.equal(lerValorBR('42,90'), 42.9)
  assert.equal(lerValorBR('42'), 42)
  assert.equal(lerValorBR('12.345.678,00'), 12345678)
  assert.equal(lerValorBR('1,2,3'), null)
})

test('normaliza o nome do estabelecimento', () => {
  assert.equal(normalizarEstabelecimento('PAG*PadariaSaoJoao'), 'PADARIASAOJOAO')
  assert.equal(normalizarEstabelecimento('MP *Lanchonete do Zé'), 'LANCHONETE DO ZE')
  assert.equal(normalizarEstabelecimento('IFD*RESTAURANTE SABOR'), 'RESTAURANTE SABOR')
  assert.equal(normalizarEstabelecimento('UBER *TRIP'), 'UBER TRIP')
  assert.equal(normalizarEstabelecimento('SUPERMERCADO BIG BOX BRASILIA DF BR'), 'SUPERMERCADO BIG BOX')
  assert.equal(normalizarEstabelecimento('POSTO SHELL LTDA 12.345.678/0001-90'), 'POSTO SHELL')
  assert.equal(normalizarEstabelecimento('Drogaria Rosário - Asa Norte'), 'DROGARIA ROSARIO')
  assert.equal(normalizarEstabelecimento('NETFLIX.COM'), 'NETFLIX.COM')
})

test('Inter: compra aprovada no crédito', () => {
  const l = lanc(n(INTER, 'Compra aprovada', 'Compra aprovada de R$ 42,90 em IFOOD *RESTAURANTE no cartão final 1234.'))
  assert.equal(l.valor, -42.9)
  assert.equal(l.tipo, 'despesa')
  assert.equal(l.movimento, 'compra')
  assert.equal(l.estabelecimento, 'IFOOD RESTAURANTE')
  assert.equal(l.final_cartao, '1234')
  assert.equal(l.instituicao, 'inter')
  assert.equal(l.data, quando)
})

test('Inter: compra no débito com valor alto', () => {
  const l = lanc(n(INTER, 'Compra no débito', 'Compra de R$ 1.234,56 no débito aprovada em MAGAZINE LUIZA. Cartão final 9876'))
  assert.equal(l.valor, -1234.56)
  assert.equal(l.estabelecimento, 'MAGAZINE LUIZA')
  assert.equal(l.final_cartao, '9876')
})

test('Inter: compra parcelada em 3x (registra a parcela)', () => {
  const l = lanc(n(INTER, 'Compra aprovada', 'Compra aprovada de R$ 300,00 em 3x no cartão final 1234 em AMAZON BR'))
  assert.equal(l.parcelas_total, 3)
  assert.equal(l.parcela_atual, 1)
  assert.equal(l.valor, -100)
  assert.equal(l.estabelecimento, 'AMAZON')
})

test('BB: compra parcelada com valor da parcela', () => {
  const l = lanc(n(BB, 'Ourocard', 'Compra aprovada no Ourocard Visa final 4321: R$ 600,00 em 10x de R$ 60,00 em LOJA CENTAURO BRASILIA'))
  assert.equal(l.valor, -60)
  assert.equal(l.parcelas_total, 10)
  assert.equal(l.final_cartao, '4321')
  assert.equal(l.instituicao, 'bb')
})

test('BB: compra no cartão final, formato "estabelecimento ... valor"', () => {
  const l = lanc(n(BB, 'BB', 'Compra no cartão final 5555 em POSTO IPIRANGA ASA SUL no valor de R$ 200,00, às 10:32.'))
  assert.equal(l.valor, -200)
  assert.equal(l.estabelecimento, 'POSTO IPIRANGA')
  assert.equal(l.final_cartao, '5555')
})

test('BB: parcela 2/10', () => {
  const l = lanc(n(BB, 'Ourocard', 'Compra parcelada aprovada: parcela 2/10 de R$ 89,90 em DROGASIL'))
  assert.equal(l.parcela_atual, 2)
  assert.equal(l.parcelas_total, 10)
  assert.equal(l.valor, -89.9)
})

test('Samsung Wallet: título com a loja e cartão com bolinhas', () => {
  const l = lanc(n(WALLET, 'SUPERMERCADO TATICO', 'R$ 87,35 com Inter Mastercard •••• 1234'))
  assert.equal(l.valor, -87.35)
  assert.equal(l.estabelecimento, 'SUPERMERCADO TATICO')
  assert.equal(l.final_cartao, '1234')
  assert.equal(l.nome_cartao, 'Inter Mastercard')
  assert.equal(l.instituicao, 'samsung_wallet')
})

test('Samsung Wallet: "Pagamento de R$ x em LOJA"', () => {
  const l = lanc(n(WALLET, 'Samsung Wallet', 'Pagamento de R$ 15,00 em PAG*CAFETERIA CENTRAL com Nubank Visa ••••5678'))
  assert.equal(l.valor, -15)
  assert.equal(l.estabelecimento, 'CAFETERIA CENTRAL')
  assert.equal(l.final_cartao, '5678')
  assert.equal(l.nome_cartao, 'Nubank Visa')
})

test('Pix enviado', () => {
  const l = lanc(n(INTER, 'Pix enviado', 'Você enviou um Pix de R$ 50,00 para MARIA DA SILVA.'))
  assert.equal(l.valor, -50)
  assert.equal(l.tipo, 'despesa')
  assert.equal(l.movimento, 'pix_enviado')
  assert.equal(l.estabelecimento, 'MARIA DA SILVA')
})

test('Pix recebido', () => {
  const l = lanc(n(BB, 'Pix recebido', 'Você recebeu um Pix de R$ 1.500,00 de JOAO PEREIRA.'))
  assert.equal(l.valor, 1500)
  assert.equal(l.tipo, 'receita')
  assert.equal(l.movimento, 'pix_recebido')
  assert.equal(l.estabelecimento, 'JOAO PEREIRA')
})

test('Pix recebido: "Pix recebido de R$ x"', () => {
  const l = lanc(n(INTER, 'Pix recebido!', 'Pix recebido de R$ 25,00 de Fulano de Tal'))
  assert.equal(l.valor, 25)
  assert.equal(l.estabelecimento, 'FULANO DE TAL')
})

test('Transferência para conta própria vira transferência', () => {
  const l = lanc(n(INTER, 'Transferência realizada', 'Transferência de R$ 300,00 para sua conta no Banco do Brasil realizada com sucesso (mesma titularidade).'))
  assert.equal(l.tipo, 'transferencia')
  assert.equal(l.valor, -300)
  assert.equal(l.entre_contas, true)
})

test('TED recebida', () => {
  const l = lanc(n(BB, 'TED', 'TED recebida: R$ 2.000,00 de EMPRESA XYZ LTDA'))
  assert.equal(l.valor, 2000)
  assert.equal(l.tipo, 'receita')
  assert.equal(l.estabelecimento, 'EMPRESA XYZ')
})

test('Boleto pago', () => {
  const l = lanc(n(BB, 'Pagamento realizado', 'Pagamento de boleto de R$ 150,00 para CAESB realizado com sucesso.'))
  assert.equal(l.valor, -150)
  assert.equal(l.movimento, 'boleto')
  assert.equal(l.estabelecimento, 'CAESB')
})

test('Débito automático', () => {
  const l = lanc(n(INTER, 'Débito automático', 'Débito automático de R$ 89,90 - CLARO S.A.'))
  assert.equal(l.valor, -89.9)
  assert.equal(l.estabelecimento, 'CLARO')
})

test('Pagamento da fatura é transferência', () => {
  const l = lanc(n(INTER, 'Fatura paga', 'Recebemos o pagamento da sua fatura no valor de R$ 1.000,00.'))
  assert.equal(l.tipo, 'transferencia')
  assert.equal(l.movimento, 'fatura')
  assert.equal(l.valor, -1000)
})

test('Estorno devolve dinheiro (positivo)', () => {
  const l = lanc(n(INTER, 'Estorno', 'Estorno de R$ 42,90 em IFOOD no cartão final 1234.'))
  assert.equal(l.valor, 42.9)
  assert.equal(l.movimento, 'estorno')
  assert.equal(l.estabelecimento, 'IFOOD')
})

test('Saque', () => {
  const l = lanc(n(BB, 'Saque', 'Saque de R$ 200,00 realizado no terminal.'))
  assert.equal(l.valor, -200)
  assert.equal(l.estabelecimento, 'SAQUE')
})

test('ignora o que não é movimentação', () => {
  const casos: [NotificacaoEntrada, string][] = [
    [n(INTER, 'Código de segurança', 'Seu código de segurança é 123456. Não compartilhe.'), 'código'],
    [n(BB, 'BB', 'Use o código 998877 para confirmar a compra de R$ 50,00'), 'código com valor'],
    [n(INTER, 'Aproveite!', 'Ganhe R$ 20 de cashback na sua primeira compra no Inter Shop'), 'propaganda'],
    [n(INTER, 'Fatura', 'A fatura do seu cartão fechou no valor de R$ 1.234,56. Vencimento em 10/01.'), 'fatura fechou'],
    [n(BB, 'Compra negada', 'Compra de R$ 99,00 em LOJA X foi negada.'), 'negada'],
    [n(WALLET, 'Samsung Wallet', 'Cartão adicionado com sucesso'), 'wallet sem valor'],
    [n('com.whatsapp', 'Fulano', 'Te mandei R$ 10 no Pix'), 'outro app'],
    [n(BB, 'Pagamento agendado', 'Pagamento de boleto de R$ 80,00 agendado para 25/12.'), 'agendado'],
  ]
  for (const [x, nome] of casos) {
    const r = classificar(x)
    assert.equal(r.ok, false, nome)
    if (!r.ok) assert.equal(r.status, 'ignorada', `${nome}: ${r.motivo}`)
  }
})

test('marca erro quando parece financeira mas não dá para ler', () => {
  const r = classificar(n(INTER, 'Compra aprovada', 'Compra aprovada no cartão final 1234'))
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.status, 'erro')
  const r2 = classificar(n(BB, 'Pix', 'Pix de R$ 10,00'))
  assert.equal(r2.ok, false)
  if (!r2.ok) assert.equal(r2.status, 'erro')
})

test('fallback genérico: valor + "em LUGAR"', () => {
  const l = lanc(n(BB, 'BB informa', 'R$ 35,00 em PADARIA PAO QUENTE'))
  assert.equal(l.valor, -35)
  assert.equal(l.estabelecimento, 'PADARIA PAO QUENTE')
})

test('texto_grande mais completo é usado', () => {
  const l = lanc(n(INTER, 'Compra aprovada', 'Compra aprovada de R$ 12,00', 'Compra aprovada de R$ 12,00 em STARBUCKS no cartão final 1111'))
  assert.equal(l.estabelecimento, 'STARBUCKS')
  assert.equal(l.final_cartao, '1111')
})

test('ignora "saldo disponível" ao achar o valor', () => {
  const l = lanc(n(INTER, 'Compra aprovada', 'Saldo disponível R$ 5.000,00. Compra aprovada de R$ 20,00 em UBER *TRIP'))
  assert.equal(l.valor, -20)
})

// ---------------------------------------------------------------- categorias

const CATS = [
  'Delivery', 'Transporte', 'Combustível', 'Mercado', 'Assinaturas', 'Saúde', 'Compras', 'Alimentação',
  'Outras receitas', 'Salário', 'Transferência entre contas',
].map((nome, i) => ({ id: `c${i}`, nome }))
const id = (nome: string) => CATS.find((c) => c.nome === nome)!.id

test('palavras-chave padrão', () => {
  assert.equal(categoriaPorPalavra('IFOOD RESTAURANTE'), 'Delivery')
  assert.equal(categoriaPorPalavra('RAPPI BRASIL'), 'Delivery')
  assert.equal(categoriaPorPalavra('UBER TRIP'), 'Transporte')
  assert.equal(categoriaPorPalavra('UBER EATS'), 'Delivery')
  assert.equal(categoriaPorPalavra('99 POP'), 'Transporte')
  assert.equal(categoriaPorPalavra('POSTO IPIRANGA'), 'Combustível')
  assert.equal(categoriaPorPalavra('SHELL BOX'), 'Combustível')
  assert.equal(categoriaPorPalavra('SUPERMERCADO BIG BOX'), 'Mercado')
  assert.equal(categoriaPorPalavra('TATICO'), 'Mercado')
  assert.equal(categoriaPorPalavra('NETFLIX.COM'), 'Assinaturas')
  assert.equal(categoriaPorPalavra('AMAZON PRIME'), 'Assinaturas')
  assert.equal(categoriaPorPalavra('AMAZON'), 'Compras')
  assert.equal(categoriaPorPalavra('MERCADOLIVRE'), 'Compras')
  assert.equal(categoriaPorPalavra('DROGASIL'), 'Saúde')
  assert.equal(categoriaPorPalavra('Farmácia Popular'), 'Saúde')
  assert.equal(categoriaPorPalavra('BARBEARIA DO ZE'), null)
  assert.equal(categoriaPorPalavra('MARIA DA SILVA'), null)
})

test('regras do usuário vêm primeiro e ignoram acento/maiúsculas', () => {
  const regras = [
    { padrao: 'padaria', categoria_id: id('Mercado') },
    { padrao: 'PADARIA PÃO QUENTE', categoria_id: id('Alimentação') },
  ]
  assert.equal(regraQueBate('PADARIA PAO QUENTE', regras)?.categoria_id, id('Alimentação'))
  const l = lanc(n(INTER, 'Compra', 'Compra aprovada de R$ 9,00 em IFOOD'))
  assert.equal(categorizar(l, [{ padrao: 'Ifood', categoria_id: id('Alimentação') }], CATS), id('Alimentação'))
  assert.equal(categorizar(l, [], CATS), id('Delivery'))
})

test('categorias por tipo', () => {
  assert.equal(categorizar(lanc(n(BB, 'Pix', 'Você recebeu um Pix de R$ 10,00 de FULANO')), [], CATS), id('Outras receitas'))
  assert.equal(categorizar(lanc(n(BB, 'TED', 'TED recebida: R$ 5.000,00 de EMPRESA - SALARIO')), [], CATS), id('Salário'))
  assert.equal(
    categorizar(lanc(n(INTER, 'Fatura', 'Pagamento da fatura de R$ 100,00 realizado')), [], CATS),
    id('Transferência entre contas'),
  )
  assert.equal(categorizar(lanc(n(INTER, 'Pix', 'Você enviou um Pix de R$ 50,00 para MARIA')), [], CATS), null)
  // IFD* some do estabelecimento, mas a descrição crua ainda indica delivery
  const l = lanc(n(INTER, 'Compra', 'Compra aprovada de R$ 30,00 em IFD*BURGUER DO ZE'))
  assert.equal(l.estabelecimento, 'BURGUER DO ZE')
  assert.equal(categorizar(l, [], CATS), id('Delivery'))
})
