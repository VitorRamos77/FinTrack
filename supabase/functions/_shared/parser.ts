// Lê o texto de uma notificação do Inter, do Banco do Brasil ou da Samsung Wallet e diz se é uma
// movimentação (compra, Pix, transferência, boleto, estorno...). TypeScript puro, sem dependências:
// roda no Deno (Edge Functions) e no Node (testes: node --test supabase/functions/_shared/parser.test.ts).
// Valor negativo = saída de dinheiro.

export type Instituicao = 'inter' | 'bb' | 'samsung_wallet'
export type TipoLancamento = 'despesa' | 'receita' | 'transferencia'
export type Movimento =
  | 'compra'
  | 'pix_enviado'
  | 'pix_recebido'
  | 'transferencia_enviada'
  | 'transferencia_recebida'
  | 'boleto'
  | 'fatura'
  | 'estorno'
  | 'saque'
  | 'outro'

export type NotificacaoEntrada = {
  pacote: string
  titulo?: string | null
  texto?: string | null
  texto_grande?: string | null
  postada_em?: string | number | Date | null
}

export type Lancamento = {
  valor: number
  tipo: TipoLancamento
  movimento: Movimento
  estabelecimento: string | null
  descricao: string
  final_cartao?: string
  nome_cartao?: string
  parcela_atual?: number
  parcelas_total?: number
  instituicao: Instituicao
  /** ISO 8601, vindo de postada_em (ou agora, se faltar). */
  data: string
  /** true para "entre contas próprias" (Pix/TED para si mesmo, pagamento de fatura). */
  entre_contas?: boolean
}

export type Classificacao =
  | { ok: true; lancamento: Lancamento }
  | { ok: false; status: 'ignorada' | 'erro'; motivo: string }

export const PACOTES: Record<string, Instituicao> = {
  'br.com.intermedium': 'inter',
  'br.com.bb.android': 'bb',
  'com.samsung.android.spay': 'samsung_wallet',
}

// ---------------------------------------------------------------- utilidades

export function semAcentos(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

/** "1.234,56" -> 1234.56; "42" -> 42; "1234,5" -> 1234.5 */
export function lerValorBR(s: string): number | null {
  const limpo = s.trim().replace(/\s/g, '')
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+(,\d{1,2})?$/.test(limpo)) return null
  const n = Number(limpo.replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : null
}

type ValorAchado = { valor: number; inicio: number; fim: number }

const RE_VALOR = /(-\s*)?R\$\s*(-\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/g

function valoresNoTexto(texto: string): ValorAchado[] {
  const achados: ValorAchado[] = []
  for (const m of texto.matchAll(RE_VALOR)) {
    const v = lerValorBR(m[3])
    if (v === null) continue
    const inicio = m.index ?? 0
    const antes = texto.slice(Math.max(0, inicio - 30), inicio).toLowerCase()
    // "saldo disponível R$ 1.000", "limite disponível de R$ 500": não é o valor da movimentação.
    if (/(saldo|limite|disponivel)[^.\n]*$/.test(antes)) continue
    achados.push({ valor: v, inicio, fim: inicio + m[0].length })
  }
  return achados
}

// Prefixos de maquininha / intermediador que aparecem antes do nome da loja.
const PREFIXOS = [
  'PAGSEGURO',
  'PAGSEG',
  'PAG',
  'PG',
  'MERCADOPAGO',
  'MERPAGO',
  'MP',
  'IFD',
  'SUMUP',
  'STONE',
  'CIELO',
  'GETNET',
  'PICPAY',
  'PP',
  'PAYPAL',
  'EBANX',
  'EBN',
  'DL',
  'ZP',
  'ZOOP',
  'EC',
  'HNA',
  'TON',
  'INFINITEPAY',
  'IPAY',
  'SQ',
  'DM',
  'GOOGLE',
]

const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
const CIDADES = [
  'BRASILIA',
  'TAGUATINGA',
  'AGUAS CLARAS',
  'CEILANDIA',
  'SAMAMBAIA',
  'GUARA',
  'SOBRADINHO',
  'PLANALTINA',
  'GAMA',
  'ASA NORTE',
  'ASA SUL',
  'LAGO SUL',
  'LAGO NORTE',
  'SUDOESTE',
  'NOROESTE',
  'VICENTE PIRES',
  'RIACHO FUNDO',
  'NUCLEO BANDEIRANTE',
  'CRUZEIRO',
  'JARDIM BOTANICO',
  'VALPARAISO',
  'GOIANIA',
  'SAO PAULO',
  'RIO DE JANEIRO',
  'RIO DE JANEIR', // cortado pelo limite de letras da maquininha
  'BELO HORIZONTE',
  'OSASCO',
  'BARUERI',
  'CURITIBA',
  'PORTO ALEGRE',
  'SALVADOR',
  'RECIFE',
  'FORTALEZA',
  'CAMPINAS',
  'SAO PAULO SP',
]

/**
 * Nome de loja normalizado: maiúsculas, sem acentos, sem "PAG*", "MP*", "IFD*", "*",
 * sem CNPJ, sem cidade/UF/"BR" no fim e sem "LTDA"/"ME"/"EIRELI".
 */
export function normalizarEstabelecimento(bruto: string | null | undefined): string | null {
  if (!bruto) return null
  let s = semAcentos(bruto).toUpperCase()
  // CNPJ / CPF / sequências longas de números
  s = s.replace(/\b\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}\b/g, ' ')
  s = s.replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, ' ')
  s = s.replace(/\b\d{6,}\b/g, ' ')
  // prefixos de maquininha: "PAG*LOJA", "MP *LOJA", "IFD*LOJA"
  let mudou = true
  while (mudou) {
    mudou = false
    for (const p of PREFIXOS) {
      const re = new RegExp(`^\\s*${p}\\s*\\*\\s*`)
      if (re.test(s)) {
        s = s.replace(re, '')
        mudou = true
      }
    }
  }
  s = s.replace(/\*/g, ' ')
  s = s.replace(/[^A-Z0-9&'.\-/ ]/g, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  // sufixos: " BR", " BRA", UF, cidade, razão social — repetidos (ex.: "LOJA BRASILIA DF BR")
  for (let i = 0; i < 4; i++) {
    const antes = s
    s = s.replace(/[\s\-/.]+(BR|BRA|BRASIL)$/, '')
    const palavras = s.split(' ')
    if (palavras.length > 1 && UFS.includes(palavras[palavras.length - 1])) s = palavras.slice(0, -1).join(' ')
    for (const c of CIDADES) {
      if (s.length > c.length + 2 && s.endsWith(' ' + c)) s = s.slice(0, -(c.length + 1))
    }
    s = s.replace(/\s+(LTDA|LTDA ME|ME|EPP|EIRELI|S\/A|S\.A\.?|SA)$/, '')
    s = s.replace(/[\s\-/.,]+$/, '').trim()
    if (s === antes) break
  }
  return s.length >= 2 ? s : null
}

// ---------------------------------------------------------------- extração

// Onde termina o nome de um lugar/pessoa dentro de uma frase.
const FIM =
  String.raw`(?=\s*$|\s*\n|[.;!](?:\s|$)|,\s|\s+-\s|\s+(?:no valor|valor|em \d|no dia|dia \d|as \d|a[s]? \d{1,2}[:h]|às|com (?:o |seu |sua )?cart|no cart|pelo cart|do cart|com final|final \d|foi |pelo |pela |via |em \d{2}\/|\d{2}\/\d{2}|R\$|parcelad|em \d+x|de R\$|realizad|efetuad|aprovad|confirmad|com sucesso|na conta|na sua conta|para sua conta|chave|com [^\n]{0,40}?[•●∙·*]{2,}))`

const PALAVRA_RUIM = /^(cart[aã]o|conta|credito|debito|dia|seu|sua|o |a |um |uma |\d|r\$|valor|final|nome|favor|sucesso)/i

function limparNome(s: string | undefined | null): string | null {
  if (!s) return null
  const t = s.replace(/^[\s:"'“”-]+|[\s:"'“”-]+$/g, '').trim()
  if (t.length < 2 || PALAVRA_RUIM.test(t)) return null
  return t.slice(0, 80)
}

function primeiro(texto: string, padroes: RegExp[]): string | null {
  for (const re of padroes) {
    const m = texto.match(re)
    const nome = limparNome(m?.[1])
    if (nome) return nome
  }
  return null
}

function lugarDaCompra(base: string, valor: ValorAchado | undefined): string | null {
  const depois = valor ? base.slice(valor.fim) : ''
  return primeiro(base, [
    new RegExp(String.raw`(?:estabelecimento|local|loja|lojista)\s*:?\s+(.+?)${FIM}`, 'i'),
    new RegExp(String.raw`(?:compra|pagamento|gasto|transacao)[a-z ]{0,30}?\s+(?:em|no|na)\s+(?!R\$)(.+?)\s+(?:de|no valor de|valor de|valor)\s+R\$`, 'i'),
  ]) ?? primeiro(depois, [
    new RegExp(String.raw`^\s*(?:\(.*?\)\s*)?(?:(?:em|parcelad[oa] em)\s+\d{1,2}\s*(?:x|vezes)(?:\s+de\s+R\$\s*[\d.,]+)?\s*)?(?:,\s*)?(?:aprovad[oa]\s+)?(?:em|no|na|para)\s+(.+?)${FIM}`, 'i'),
    new RegExp(String.raw`\b(?:em|no|na)\s+([A-Z0-9][A-Z0-9*&'.\-/ ]{2,}?)${FIM}`),
  ]) ?? primeiro(base, [
    new RegExp(String.raw`\b(?:em|no|na)\s+([A-Z0-9][A-Z0-9*&'.\-/ ]{2,}?)${FIM}`),
  ])
}

function contraparte(base: string, valor: ValorAchado | undefined, preps: string): string | null {
  const re1 = new RegExp(String.raw`\b(?:${preps})\s+(?!R\$)(.+?)${FIM}`, 'i')
  const depois = valor ? base.slice(valor.fim) : ''
  return primeiro(depois, [re1]) ?? primeiro(base, [re1])
}

function finalDoCartao(base: string): string | undefined {
  const m =
    base.match(/(?:final|finais|terminad[oa] em|terminacao|com final)\s*:?\s*(\d{4})\b/i) ??
    base.match(/[•●∙·*xX]{2,}\s?(\d{4})\b/)
  return m?.[1]
}

function nomeDoCartao(base: string): string | undefined {
  const m = base.match(/([A-Za-z][A-Za-z0-9+& ]{1,40}?)\s*[•●∙·*]{2,}\s?\d{4}\b/)
  if (!m) return undefined
  let n = m[1].trim()
  n = n.replace(/^(?:.*\b)?(?:com o|com|no|pelo|usando o|usando|seu|sua|de|do)\s+/i, '').trim()
  n = n.replace(/\s+(?:final|cartao)$/i, '').trim()
  return n.length >= 2 ? n.slice(0, 60) : undefined
}

function parcelas(base: string): { atual: number; total: number; valorParcela?: number } | null {
  let m = base.match(/parcela\s+(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})/i)
  if (m) return { atual: Number(m[1]), total: Number(m[2]) }
  m = base.match(/\b(\d{1,2})\s*\/\s*(\d{1,2})\b(?=[^\n]*parcel)/i)
  if (m) return { atual: Number(m[1]), total: Number(m[2]) }
  m = base.match(/(?:em|parcelad[oa] em)\s+(\d{1,2})\s*(?:x|vezes)(?:\s+de\s+R\$\s*([\d.,]+))?/i)
  if (!m) m = base.match(/\b(\d{1,2})\s*x\s+de\s+R\$\s*([\d.,]+)/i)
  if (m) {
    const total = Number(m[1])
    if (total < 2) return null
    const vp = m[2] ? lerValorBR(m[2]) : null
    return { atual: 1, total, valorParcela: vp ?? undefined }
  }
  return null
}

// ---------------------------------------------------------------- classificação

const RE_CODIGO = /codigo de (?:seguranca|verificacao|acesso|confirmacao)|seu codigo|use o codigo|nao compartilhe|token|senha|autenticacao|\bcodigo:?\s*\d{4,}/
const RE_NEGADA = /negad|recusad|nao aprovad|nao autorizad|nao realizad|nao foi (?:aprovad|autorizad|realizad|concluid)|bloquead|falhou|sem saldo|saldo insuficiente/
const RE_PROMO = /aproveite|ganhe|oferta|promoc|conheca|simule|contrate|emprestimo|pre-?aprovad|convide|indique|baixe|atualize o app|novidade|invista|investir|rendimento|seguro |consorcio|parcele sua fatura|antecipe|cashback de ate|desconto de|cupom|black friday|sorteio|participe/
const RE_FORTE = /compra (?:aprovada|realizada|efetuada|no (?:credito|debito))|pix (?:recebido|enviado|realizado|efetuado)|voce (?:recebeu|enviou|fez|pagou|realizou)|transferencia (?:recebida|enviada|realizada|efetuada)/
const RE_INFO = /fatura (?:fechou|fechada|esta fechada|disponivel|esta disponivel|vence|vencendo|aberta)|vencimento|lembrete|agendad|programad|limite (?:disponivel|aumentou|atualizado)|saldo (?:disponivel|atual)|resumo|extrato|cartao (?:adicionado|cadastrado|bloqueado|desbloqueado)|bem-vindo/
const RE_FINANCEIRO = /compra|pix|transfer|pagamento|pago|paga\b|debito|credito|boleto|saque|estorno|cartao|recebeu|enviou|valor/

function texto(n: NotificacaoEntrada): string {
  const t = (n.texto ?? '').trim()
  const g = (n.texto_grande ?? '').trim()
  const corpo = g && g.length >= t.length ? (g.includes(t) ? g : `${t}\n${g}`) : t || g
  return [(n.titulo ?? '').trim(), corpo].filter(Boolean).join('\n')
}

function dataIso(p: NotificacaoEntrada['postada_em']): string {
  if (p === null || p === undefined) return new Date().toISOString()
  const d = p instanceof Date ? p : new Date(p)
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString()
}

export function classificar(n: NotificacaoEntrada): Classificacao {
  const instituicao = PACOTES[n.pacote]
  if (!instituicao) return { ok: false, status: 'ignorada', motivo: 'app não suportado' }

  const original = texto(n)
  if (!original) return { ok: false, status: 'ignorada', motivo: 'sem texto' }
  const base = semAcentos(original)
  const t = base.toLowerCase()
  const valores = valoresNoTexto(base)
  const v = valores[0]

  if (RE_CODIGO.test(t)) return { ok: false, status: 'ignorada', motivo: 'código de segurança' }
  if (RE_NEGADA.test(t) && !/estorn/.test(t)) return { ok: false, status: 'ignorada', motivo: 'não aprovada' }
  const forte = RE_FORTE.test(t)
  if (RE_PROMO.test(t) && !forte) return { ok: false, status: 'ignorada', motivo: 'propaganda' }

  const final_cartao = finalDoCartao(base)
  const nome_cartao = nomeDoCartao(base)
  const comum = {
    descricao: original.replace(/\s+/g, ' ').trim().slice(0, 500),
    instituicao,
    data: dataIso(n.postada_em),
    ...(final_cartao ? { final_cartao } : {}),
    ...(nome_cartao ? { nome_cartao } : {}),
  }
  const pronto = (l: Omit<Lancamento, keyof typeof comum>): Classificacao => ({
    ok: true,
    lancamento: { ...comum, ...l, estabelecimento: normalizarEstabelecimento(l.estabelecimento) },
  })
  const semValor = (o: string): Classificacao => ({ ok: false, status: 'erro', motivo: `${o} sem valor legível` })

  // Estorno / reembolso: dinheiro volta. Fica como despesa positiva (abate o gasto da categoria).
  if (/estorn|reembols|devolucao|compra cancelada|cancelamento da compra/.test(t)) {
    if (!v) return semValor('estorno')
    return pronto({
      valor: v.valor,
      tipo: 'despesa',
      movimento: 'estorno',
      estabelecimento: lugarDaCompra(base, v) ?? contraparte(base, v, 'de|do|da'),
    })
  }

  // Pagamento da fatura do cartão: dinheiro trocando de conta (não é gasto novo).
  if (/pagamento (?:da|de|do) (?:sua )?fatura|fatura (?:foi )?paga|pagamento do cartao|recebemos o pagamento/.test(t)) {
    if (!v) return semValor('pagamento de fatura')
    return pronto({
      valor: -v.valor,
      tipo: 'transferencia',
      movimento: 'fatura',
      estabelecimento: 'PAGAMENTO FATURA',
      entre_contas: true,
    })
  }

  // Pix / TED / DOC / transferência
  if (/\bpix\b|transferencia|\bted\b|\bdoc\b|transferiu/.test(t) && !/compra/.test(t)) {
    const ehPix = /\bpix\b/.test(t)
    const proprio = /mesma titularidade|entre contas|para voce mesmo|para sua conta|conta propria|contas proprias/.test(t)
    const recebido = /recebeu|recebid|recebimento|entrada|caiu na|creditad|credito de|chegou/.test(t)
    const enviado = /enviou|enviad|envio|realizad|efetuad|transferiu|voce fez|pagou|pagamento|saida|debitad|para\s/.test(t)
    if (recebido || enviado) {
      if (!v) return semValor(ehPix ? 'Pix' : 'transferência')
      if (recebido && !/voce (?:enviou|fez|pagou|transferiu)/.test(t)) {
        return pronto({
          valor: v.valor,
          tipo: proprio ? 'transferencia' : 'receita',
          movimento: ehPix ? 'pix_recebido' : 'transferencia_recebida',
          estabelecimento: contraparte(base, v, 'de|do|da|pagador:?|remetente:?|origem:?'),
          ...(proprio ? { entre_contas: true } : {}),
        })
      }
      return pronto({
        valor: -v.valor,
        tipo: proprio ? 'transferencia' : 'despesa',
        movimento: ehPix ? 'pix_enviado' : 'transferencia_enviada',
        estabelecimento: contraparte(base, v, 'para|a|ao|favorecido:?|destinatario:?|beneficiario:?|recebedor:?'),
        ...(proprio ? { entre_contas: true } : {}),
      })
    }
    if (v) return { ok: false, status: 'erro', motivo: 'transferência sem direção (enviada ou recebida?)' }
  }

  // Boleto / pagamento de conta / débito automático
  if (/boleto|pagamento (?:realizado|efetuado|confirmado|aprovado|de conta)|conta paga|debito automatico|voce pagou|pagamento de/.test(t) && !/compra/.test(t)) {
    if (RE_INFO.test(t) && !forte && !/realizad|efetuad|confirmad|pago|paga\b|pagou/.test(t))
      return { ok: false, status: 'ignorada', motivo: 'aviso de boleto/vencimento' }
    if (!v) return semValor('pagamento')
    return pronto({
      valor: -v.valor,
      tipo: 'despesa',
      movimento: 'boleto',
      estabelecimento:
        primeiro(base, [
          new RegExp(String.raw`(?:beneficiario|favorecido|cedente|empresa)\s*:?\s+(.+?)${FIM}`, 'i'),
          new RegExp(String.raw`R\$\s*[\d.,]+\s+-\s+(.+?)${FIM}`, 'i'),
        ]) ??
        contraparte(base, v, 'para|a|ao|em|de') ??
        primeiro(base, [new RegExp(String.raw`debito automatico[ \t]*(?:\bde\b|-|:)?[ \t]*(?!R\$)(.+?)${FIM}`, 'i')]),
    })
  }

  // Saque
  if (/\bsaque\b|sacou/.test(t)) {
    if (!v) return semValor('saque')
    return pronto({ valor: -v.valor, tipo: 'despesa', movimento: 'saque', estabelecimento: 'SAQUE' })
  }

  // Avisos sem movimentação (fatura fechou, limite, vencimento...)
  if (RE_INFO.test(t) && !forte && !/compra/.test(t)) return { ok: false, status: 'ignorada', motivo: 'aviso informativo' }

  // Compra no cartão (crédito/débito)
  const pareceCompra = /compra|gasto|transacao|aprovad|voce usou|cartao|debito|credito|pagamento com/.test(t)
  if (pareceCompra || (instituicao === 'samsung_wallet' && v)) {
    if (!v) return semValor('compra')
    const p = parcelas(base)
    let valor = v.valor
    if (p?.valorParcela) valor = p.valorParcela
    else if (p && p.total > 1 && p.atual === 1 && /em\s+\d{1,2}\s*(?:x|vezes)/i.test(base)) valor = Math.round((v.valor / p.total) * 100) / 100
    let lugar = lugarDaCompra(base, v)
    if (!lugar && instituicao === 'samsung_wallet' && n.titulo && !/samsung|wallet|\bpay\b|compra|pagamento|transa|cart|aprovad/i.test(n.titulo))
      lugar = n.titulo
    return pronto({
      valor: -valor,
      tipo: 'despesa',
      movimento: 'compra',
      estabelecimento: lugar,
      ...(p ? { parcela_atual: p.atual, parcelas_total: p.total } : {}),
    })
  }

  // Fallback genérico: "R$ x em/no/na LUGAR"
  if (v) {
    const lugar = lugarDaCompra(base, v)
    if (lugar) {
      const entrada = /receb|credit|entrada|deposit/.test(t)
      return pronto({
        valor: entrada ? v.valor : -v.valor,
        tipo: entrada ? 'receita' : 'despesa',
        movimento: 'outro',
        estabelecimento: lugar,
      })
    }
    if (RE_FINANCEIRO.test(t)) return { ok: false, status: 'erro', motivo: 'valor encontrado, mas não deu para entender a movimentação' }
  }
  return { ok: false, status: 'ignorada', motivo: 'não é movimentação' }
}

/** Atalho: o lançamento, ou null quando não é movimentação ou não deu para ler. */
export function parseNotificacao(n: NotificacaoEntrada): Lancamento | null {
  const r = classificar(n)
  return r.ok ? r.lancamento : null
}
