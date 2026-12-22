// Cliente mínimo da API da Pluggy (plano pessoal, Meu Pluggy) e tradução do que ela devolve para o
// formato do FinTrack. TypeScript puro: roda no Deno e nos testes do Node.
import { normalizarEstabelecimento, semAcentos, type Movimento, type TipoLancamento } from './parser.ts'

const API = 'https://api.pluggy.ai'

export type ItemPluggy = {
  id: string
  status: string
  executionStatus?: string
  error?: { code: string; message: string } | null
  lastUpdatedAt?: string | null
  consentExpiresAt?: string | null
}
export type ContaPluggy = {
  id: string
  type: 'BANK' | 'CREDIT'
  subtype?: string
  number?: string | null
  name?: string | null
  marketingName?: string | null
  balance?: number | null
  currencyCode?: string
  taxNumber?: string | null
  bankData?: { transferNumber?: string | null } | null
  creditData?: { balanceDueDate?: string | null; brand?: string | null } | null
}
type Parte = { name?: string | null; documentNumber?: { value?: string | null } | null } | null
export type TransacaoPluggy = {
  id: string
  description: string
  descriptionRaw?: string | null
  amount: number
  amountInAccountCurrency?: number | null
  currencyCode?: string
  date: string
  type?: 'DEBIT' | 'CREDIT'
  status?: string
  category?: string | null
  operationType?: string | null
  paymentData?: { payer?: Parte; receiver?: Parte } | null
  merchant?: { name?: string | null } | null
  creditCardMetadata?: {
    installmentNumber?: number
    totalInstallments?: number
    purchaseDate?: string
    transactionDateTime?: string
    cardNumber?: string
  } | null
}
export type FaturaPluggy = { id: string; dueDate: string; billClosingDate?: string | null; totalAmount: number }
export type InvestimentoPluggy = { id: string; balance?: number | null; amount?: number | null; status?: string; currencyCode?: string }

export interface Pluggy {
  itens(): Promise<ItemPluggy[] | null>
  item(id: string): Promise<ItemPluggy>
  contas(itemId: string): Promise<ContaPluggy[]>
  transacoes(contaId: string, de: string, ate: string): Promise<TransacaoPluggy[]>
  faturas(contaId: string): Promise<FaturaPluggy[]>
  investimentos(itemId: string): Promise<InvestimentoPluggy[]>
}

export class ErroPluggy extends Error {
  status: number
  codigo: string
  constructor(status: number, codigo: string, mensagem: string) {
    super(mensagem)
    this.status = status
    this.codigo = codigo
  }
}

export async function conectarPluggy(clientId: string, clientSecret: string): Promise<Pluggy> {
  const r = await fetch(`${API}/auth`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, clientSecret }),
  })
  if (!r.ok) {
    throw new ErroPluggy(
      r.status,
      'CREDENCIAIS',
      r.status < 500 ? 'A Pluggy recusou o Client ID ou o Client Secret. Confira os dois nos Secrets do Supabase.' : 'A Pluggy está fora do ar agora. Tente mais tarde.',
    )
  }
  const { apiKey } = await r.json()

  // deno-lint-ignore no-explicit-any
  async function get(caminho: string): Promise<any> {
    for (let tentativa = 0; ; tentativa++) {
      const r = await fetch(API + caminho, { headers: { 'X-API-KEY': apiKey } })
      if (r.ok) return r.json()
      if ((r.status === 429 || r.status >= 500) && tentativa < 2) {
        await new Promise((ok) => setTimeout(ok, 1500 * (tentativa + 1)))
        continue
      }
      const e = await r.json().catch(() => ({}))
      throw new ErroPluggy(r.status, String(e?.codeDescription ?? e?.code ?? r.status), String(e?.message ?? `erro ${r.status}`))
    }
  }
  const q = encodeURIComponent
  /** Segue o "next" da Pluggy, que já vem como query string pronta. */
  async function todas<T>(caminho: string, inicio: string, repetir = ''): Promise<T[]> {
    const tudo: T[] = []
    let query: string | null = inicio + repetir
    for (let pagina = 0; query && pagina < 200; pagina++) {
      const r: { results?: T[]; next?: string | null } = await get(caminho + query)
      tudo.push(...(r.results ?? []))
      query = r.next ?? null
      if (query && repetir && !query.includes('dateFrom=')) query += repetir
    }
    return tudo
  }

  return {
    async itens() {
      try {
        return await todas<ItemPluggy>('/v2/items', '')
      } catch (e) {
        // No plano pessoal a listagem pode não estar liberada: aí o usuário informa o ID.
        if (e instanceof ErroPluggy && e.status < 500) return null
        throw e
      }
    },
    item: (id) => get(`/items/${q(id)}`),
    contas: async (itemId) => (await get(`/accounts?itemId=${q(itemId)}`)).results ?? [],
    transacoes: (contaId, de, ate) => todas('/v2/transactions', `?accountId=${q(contaId)}`, `&dateFrom=${de}&dateTo=${ate}`),
    faturas: async (contaId) => (await get(`/bills?accountId=${q(contaId)}`)).results ?? [],
    investimentos: async (itemId) => (await get(`/investments?itemId=${q(itemId)}`)).results ?? [],
  }
}

// ---------------------------------------------------------------- tradução

const COMPE: Record<string, string> = { '077': 'inter', '001': 'bb' }

/** Banco de verdade: no conector MeuPluggy ele só aparece no código COMPE da conta corrente. */
export function instituicaoDasContas(contas: ContaPluggy[]): string | null {
  for (const c of contas) {
    const inst = COMPE[(c.bankData?.transferNumber ?? '').split('/')[0]]
    if (inst) return inst
  }
  return null
}

const FUSO_MS = 3 * 60 * 60 * 1000 // Brasília, sem horário de verão
/** Dia "AAAA-MM-DD" em Brasília. */
export const diaBR = (d: string | number | Date) => new Date(new Date(d).getTime() - FUSO_MS).toISOString().slice(0, 10)
export const somarDias = (dia: string, n: number) => new Date(Date.parse(dia + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10)
export const distanciaDias = (de: string, ate: string) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 86400000)

/** Data pura (meia-noite em UTC ou em Brasília) não tem hora de verdade. */
function lerData(iso: string): { dia: string; hora: string | null } {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso) || /T00:00:00(\.0+)?(Z|\+00:00)$/.test(iso)) return { dia: iso.slice(0, 10), hora: null }
  if (/T03:00:00(\.0+)?(Z|\+00:00)$/.test(iso)) return { dia: iso.slice(0, 10), hora: null }
  return { dia: diaBR(iso), hora: new Date(iso).toISOString() }
}

export type LancamentoBanco = {
  externo_id: string
  valor: number
  tipo: TipoLancamento
  movimento: Movimento
  estabelecimento: string | null
  descricao: string
  dia: string
  data: string
  parcela_atual: number | null
  parcelas_total: number | null
  final_cartao: string | null
  /** Nome da categoria do FinTrack sugerida pela categoria da Pluggy. */
  sugestao: string | null
}

const RE_FATURA = /(PAG(AMENTO|TO)?\b.*(FATURA|CARTAO|\bCART\b)|DEB(ITO)?\b.*FATURA|FATURA.*PAG)/
const RE_PAGAMENTO_NO_CARTAO = /PAGAMENTO|PAGTO|\bPGTO\b|\bPAG\b.*(BOLETO|FATURA|DEBITO)/
const RE_APLICACAO = /\b(APLICACAO|APLIC|RESGATE|RESG)\b|RENDE FACIL/
const RE_RENDIMENTO = /RENDIMENTO|JUROS SOBRE|DIVIDENDO|\bJCP\b|EVENTO B3|\bPROV\b/
/** Débito ou crédito da corretora do próprio banco: bolsa, Tesouro Direto, COE. */
const RE_CORRETORA = /^(DEB|CRED|ESTORNO).*(\bB3\b|\bBM&F|\bTD\b|TESOURO DIRETO|\bCOE\b)/
const RE_IMPOSTO = /IMPOSTO|\bIOF\b|\bTAXA\b|TARIFA/
/** "Compra com Cartão 12/04 15:14 LOJA", "Pix - Enviado 06/06 18:18 FULANO": só o nome interessa. */
const RE_PREFIXO_BANCO =
  /^\s*(COMPRA (COM|NO) (CARTAO|DEBITO|CREDITO)|PIX\s*-?\s*(ENVIADO|RECEBIDO)|PIX\s*-\s*(ENVIO|RECEBIMENTO) DEVOLVIDO)\s*-?\s*(\d{2}\/\d{2}\s+\d{2}[:\s]?\d{2}\s+)?/
const semPrefixo = (s: string | null | undefined) => {
  if (!s) return null
  return semAcentos(s).toUpperCase().replace(RE_PREFIXO_BANCO, '').trim() || s
}
const CAT_INVESTIMENTO = /^(investments?|automatic investment|fixed income|mutual funds|variable income|margin|pension)$/i

const SUGESTOES: [RegExp, string][] = [
  [/food delivery/i, 'Delivery'],
  [/groceries/i, 'Mercado'],
  [/eating out|food and drinks|restaurant/i, 'Alimentação'],
  [/gas stations/i, 'Combustível'],
  [/airport|airline|accomm?odation|mileage|travel/i, 'Viagem'],
  [/taxi|ride|public transport|transportation|bus tickets|parking|toll|car rental|bicycle|vehicle maintenance|automotive/i, 'Transporte'],
  [/pharmacy|dentist|hospital|clinic|healthcare|optometry|gyms|wellness|fitness/i, 'Saúde'],
  [/streaming|digital services/i, 'Assinaturas'],
  [/gaming|leisure|tickets|cinema|theater|stadium|entertainment/i, 'Lazer'],
  [/^(rent|housing)$/i, 'Moradia'],
  [/electricity|water|utilities|telecommunications|internet|^mobile$|^tv$/i, 'Contas da casa'],
  [/school|university|education|courses|bookstore/i, 'Educação'],
  [/pet/i, 'Pets'],
  [/tax|fees|fines|interest charged/i, 'Impostos e taxas'],
  [/shopping|clothing|electronics|houseware|sports goods|kids|office supplies/i, 'Compras'],
]
const sugestaoDe = (cat: string | null | undefined) => (cat ? (SUGESTOES.find(([re]) => re.test(cat))?.[1] ?? null) : null)

const soNumeros = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '')
const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Traduz uma transação. Devolve null para o que ainda não aconteceu (parcela futura, Pix agendado),
 * valor zero ou dado ilegível. `corte` = instante em que a Pluggy leu o banco.
 */
export function traduzir(t: TransacaoPluggy, conta: ContaPluggy, corte: string): LancamentoBanco | null {
  const estrangeira = !!t.currencyCode && t.currencyCode !== 'BRL'
  if (estrangeira && t.amountInAccountCurrency == null) return null
  const bruto = Number(estrangeira ? t.amountInAccountCurrency : t.amount)
  if (!Number.isFinite(bruto) || r2(bruto) === 0) return null
  const cartao = conta.type === 'CREDIT'
  // Conta: negativo = saída. Cartão: positivo = compra. O campo "type", quando vem, desempata.
  const saida = t.type ? t.type === 'DEBIT' : cartao ? bruto > 0 : bruto < 0
  const valor = r2(saida ? -Math.abs(bruto) : Math.abs(bruto))

  const m = t.creditCardMetadata
  const total = m?.totalInstallments && m.totalInstallments > 1 ? m.totalInstallments : null
  let { dia, hora } = lerData(t.date)
  if (!hora && !total && m?.transactionDateTime) {
    const exata = lerData(m.transactionDateTime)
    if (exata.hora && Math.abs(distanciaDias(exata.dia, dia)) <= 3) ({ dia, hora } = exata)
  }
  const diaCorte = diaBR(corte)
  if (dia > diaCorte) return null
  // Sem hora: meio-dia, mas nunca depois da leitura do banco (o saldo lido já inclui o lançamento).
  const data = hora ?? (dia === diaCorte && `${dia}T15:00:00.000Z` > corte ? corte : `${dia}T15:00:00.000Z`)

  let parcela: number | null = null
  if (total) {
    parcela = m?.installmentNumber ?? null
    if (!parcela && m?.purchaseDate) {
      const [a, b] = [lerData(m.purchaseDate).dia, dia]
      const meses = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7))
      if (meses >= 0) parcela = Math.min(total, meses + 1)
    }
  }

  const descricao = (t.descriptionRaw || t.description || '').trim().slice(0, 500)
  const texto = semAcentos(`${t.description ?? ''} ${t.descriptionRaw ?? ''}`).toUpperCase()
  const op = t.operationType ?? ''
  const cat = t.category ?? ''
  const outro = saida ? t.paymentData?.receiver : t.paymentData?.payer
  const doc = soNumeros(outro?.documentNumber?.value)
  const mesmoDono =
    /^same person transfer/i.test(cat) || (doc.length === 11 && doc === soNumeros(conta.taxNumber))

  let tipo: TipoLancamento
  let movimento: Movimento
  let nome: string | null = t.merchant?.name || t.description
  if (cartao) {
    if (saida) [tipo, movimento] = ['despesa', 'compra']
    else if (op === 'PAGAMENTO' || op === 'PAGAMENTO_FATURA' || (op !== 'ESTORNO' && op !== 'CASHBACK' && (RE_PAGAMENTO_NO_CARTAO.test(texto) || /credit card payment/i.test(cat)))) {
      ;[tipo, movimento, nome] = ['transferencia', 'fatura', 'PAGAMENTO FATURA']
    } else [tipo, movimento] = ['despesa', 'estorno'] // abate o gasto da categoria
  } else {
    if (outro?.name) nome = outro.name
    if (saida && (/credit card payment/i.test(cat) || RE_FATURA.test(texto))) {
      ;[tipo, movimento, nome] = ['transferencia', 'fatura', 'PAGAMENTO FATURA']
    } else if (mesmoDono) [tipo, movimento] = ['transferencia', saida ? 'transferencia_enviada' : 'transferencia_recebida']
    else if (saida && RE_IMPOSTO.test(texto)) [tipo, movimento] = ['despesa', 'outro']
    else if (!saida && (op === 'RENDIMENTO_APLIC_FINANCEIRA' || RE_RENDIMENTO.test(texto))) [tipo, movimento] = ['receita', 'outro']
    else if (op === 'RESGATE_APLIC_FINANCEIRA' || RE_CORRETORA.test(texto) || CAT_INVESTIMENTO.test(cat) || RE_APLICACAO.test(texto)) [tipo, movimento] = ['transferencia', 'outro']
    else if (saida && /ESTORN|DEVOL[UV]/.test(texto)) [tipo, movimento] = ['despesa', 'outro']
    else if (!saida && /ESTORN|DEVOL[UV]/.test(texto)) [tipo, movimento] = ['despesa', 'estorno']
    else if (op === 'PIX' || op === 'TED' || op === 'DOC' || /\bPIX\b|\bTED\b/.test(texto))
      [tipo, movimento] = [saida ? 'despesa' : 'receita', saida ? 'pix_enviado' : 'pix_recebido']
    else if (op === 'SAQUE') [tipo, movimento] = ['despesa', 'saque']
    else [tipo, movimento] = [saida ? 'despesa' : 'receita', saida ? (op === 'BOLETO' ? 'boleto' : 'compra') : 'outro']
  }

  return {
    externo_id: t.id,
    valor,
    tipo,
    movimento,
    estabelecimento: normalizarEstabelecimento(semPrefixo(nome)),
    descricao,
    dia,
    data,
    parcela_atual: parcela,
    parcelas_total: total,
    final_cartao: cartao ? soNumeros(m?.cardNumber ?? conta.number).slice(-4) || null : null,
    sugestao: movimento === 'pix_enviado' ? null : sugestaoDe(cat),
  }
}
