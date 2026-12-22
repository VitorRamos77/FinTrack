// Escolhe a categoria de um lançamento. Ordem: regras do usuário -> palavras-chave padrão -> sem categoria.
// TypeScript puro (usado nas Edge Functions e nos testes do Node).
import { semAcentos, type Lancamento } from './parser.ts'

export type Regra = { padrao: string; categoria_id: string }
export type CategoriaNome = { id: string; nome: string }

export const chaveBusca = (s: string | null | undefined) =>
  semAcentos(s ?? '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Palavras-chave padrão, na ordem em que são testadas (a primeira que bater vence).
 * Termos curtos (até 4 letras) precisam aparecer como palavra inteira.
 */
export const PALAVRAS_CHAVE: [string, string[]][] = [
  ['Delivery', ['IFOOD', 'IFD', 'RAPPI', 'UBER EATS', 'UBEREATS', '99FOOD', 'ZE DELIVERY', 'ZEDELIVERY', 'AIQFOME', 'JAMES DELIVERY', 'DELIVERY']],
  ['Assinaturas', ['NETFLIX', 'SPOTIFY', 'AMAZON PRIME', 'AMAZONPRIME', 'PRIME VIDEO', 'PRIMEVIDEO', 'DISNEY', 'HBO', 'GLOBOPLAY', 'DEEZER', 'YOUTUB', 'GOOGLE ONE', 'APPLE.COM', 'APPLE COM', 'ICLOUD', 'PARAMOUNT', 'CRUNCHYROLL', 'CHATGPT', 'OPENAI', 'ANTHROPIC', 'CLAUDE.AI', 'MICROSOFT', 'CANVA', 'ADOBE', 'DROPBOX', 'TELECINE', 'MUBI', 'KINDLE UNLIMITED']],
  ['Transporte', ['UBER', '99APP', '99 APP', '99POP', '99 POP', '99TAXI', '99 TAXI', '99 TECNOLOGIA', '99 RIDE', 'CABIFY', 'INDRIVE', 'BUSER', 'METRO', 'BRB MOBILIDADE', '99 99', 'TEMBICI', 'BILHETE DIGITAL', 'ESTACIONAMENTO', 'ESTAPAR', 'PARKING', 'SEM PARAR', 'CONECTCAR', 'VELOE', 'PEDAGIO', 'TAXI', 'ONIBUS']],
  ['Combustível', ['POSTO', 'SHELL', 'IPIRANGA', 'PETROBRAS', 'BR MANIA', 'RAIZEN', 'COMBUSTIVE', 'GASOLINA', 'AUTO POSTO', 'ALE ']],
  ['Compras', ['MERCADOLIVRE', 'MERCADO LIVRE', 'MELI', 'AMAZON', 'SHOPEE', 'SHPP', 'MAGALUPAY', 'ALIEXPRESS', 'SHEIN', 'MAGALU', 'MAGAZINE LUIZA', 'AMERICANAS', 'CASAS BAHIA', 'KABUM', 'RENNER', 'RIACHUELO', 'C&A', 'ZARA', 'CENTAURO', 'DECATHLON', 'LEROY MERLIN', 'TOK STOK', 'TOKSTOK', 'NETSHOES', 'O BOTICARIO', 'BOTICARIO', 'NATURA', 'SEPHORA']],
  ['Mercado', ['SUPERMERCADO', 'SUPERMERCADOS', 'MERCADO', 'MERCADINHO', 'HIPERMERCADO', 'ATACADAO', 'ATACADISTA', 'ASSAI', 'CARREFOUR', 'PAO DE ACUCAR', 'EXTRA', 'BIG BOX', 'BIGBOX', 'ULTRABOX', 'DONA DE CASA', 'TATICO', 'COMPER', 'OBA HORTIFRUTI', 'HORTIFRUTI', 'SACOLAO', 'SAMS CLUB', 'MAKRO', 'FORT ATACADISTA', 'SUPER ADEGA', 'SUPERCEI', 'VEROM', 'ACOUGUE', 'EMPORIO']],
  ['Saúde', ['FARMACIA', 'FARMA', 'DROGASIL', 'DROGARIA', 'DROGA RAIA', 'RAIA', 'PAGUE MENOS', 'PACHECO', 'ROSARIO', 'ULTRAFARMA', 'PANVEL', 'HOSPITAL', 'CLINICA', 'LABORATORIO', 'SABIN', 'EXAME', 'ODONTO', 'DENTISTA', 'UNIMED', 'AMIL', 'HAPVIDA', 'SULAMERICA', 'CASSI', 'SMART FIT', 'SMARTFIT', 'BLUEFIT', 'ACADEMIA', 'BODYTECH', 'PSICOLOG', 'FISIOTERAPIA']],
  ['Alimentação', ['RESTAURANTE', 'LANCHONETE', 'LANCHES', 'PADARIA', 'PANIFICADORA', 'CAFE', 'CAFETERIA', 'PIZZARIA', 'PIZZA', 'BURGER', 'HAMBURGUER', 'MCDONALDS', 'MC DONALDS', 'BURGER KING', 'SUBWAY', 'OUTBACK', 'STARBUCKS', 'GIRAFFAS', 'CHURRASCARIA', 'SORVETERIA', 'SUSHI', 'BAR', 'CHOPP', 'BOTECO', 'SPOLETO', 'COCO BAMBU', 'MADERO', 'ARCOS DOURADOS', 'ZAMP', 'ACAI', 'HABIBS', 'BOB S', 'BOBS', 'KFC', 'POPEYES', 'CACAU SHOW', 'KOPENHAGEN']],
  ['Moradia', ['ALUGUEL', 'CONDOMINIO', 'QUINTOANDAR', 'QUINTO ANDAR', 'IMOBILIARIA']],
  ['Contas da casa', ['NEOENERGIA', 'CEB', 'CAESB', 'ENEL', 'CLARO', 'VIVO', 'TIM', 'OI', 'NET SERVICOS', 'SKY', 'COMGAS', 'GAS', 'ENERGIA', 'SANEAMENTO', 'INTERNET', 'TELEFONICA']],
  ['Lazer', ['CINEMA', 'CINEMARK', 'KINOPLEX', 'CINEPOLIS', 'INGRESSO', 'SYMPLA', 'EVENTIM', 'TICKETMASTER', 'STEAM', 'PLAYSTATION', 'XBOX', 'NINTENDO', 'TEATRO', 'PARQUE', 'SHOW', 'BONDINHO', 'CORCOVADO']],
  ['Viagem', ['AIRBNB', 'BOOKING', 'HOTEL', 'POUSADA', 'LATAM', 'GOL LINHAS', 'VOEGOL', 'AZUL LINHAS', 'VOEAZUL', 'DECOLAR', '123MILHAS', '123 VIAGENS', 'TAM CALLCENTER', 'SMILES', 'HURB', 'LOCALIZA', 'MOVIDA', 'UNIDAS', 'HOSTEL']],
  ['Educação', ['ESCOLA', 'ENSINO', 'HACKTHEBOX', 'FACULDADE', 'UNIVERSIDADE', 'CURSO', 'UDEMY', 'ALURA', 'COURSERA', 'LIVRARIA', 'ESTANTE VIRTUAL', 'DUOLINGO', 'COLEGIO']],
  ['Pets', ['PETZ', 'COBASI', 'PET SHOP', 'PETSHOP', 'VETERINARI', 'PETLOVE']],
  ['Impostos e taxas', ['IOF', 'DARF', 'DETRAN', 'IPVA', 'IPTU', 'TARIFA', 'ANUIDADE', 'JUROS', 'MULTA', 'RECEITA FEDERAL', 'SEFAZ', 'GRU']],
]

const SALARIO = ['SALARIO', 'FOLHA', 'PROVENTOS', 'VENCIMENTOS', 'REMUNERACAO', 'PAGAMENTO DE SALARIO']

function bate(texto: string, termo: string): boolean {
  if (termo.length > 4 && !/^\d/.test(termo)) return texto.includes(termo)
  const esc = termo.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|[^A-Z0-9])${esc}([^A-Z0-9]|$)`).test(texto)
}

/** Nome da categoria padrão para o texto (ou null). Exportado para os testes. */
export function categoriaPorPalavra(texto: string): string | null {
  // Mercado Pago é meio de pagamento, não supermercado.
  const t = chaveBusca(texto).replace(/MERCADO ?PAGO/g, '').trim()
  if (!t) return null
  if (/\bIMPOSTO/.test(t)) return 'Impostos e taxas' // senão "POSTO" bate dentro de "IMPOSTO"
  for (const [cat, termos] of PALAVRAS_CHAVE) if (termos.some((p) => bate(t, p))) return cat
  return null
}

/** A regra mais específica (padrão mais longo) que o estabelecimento contém. */
export function regraQueBate<R extends Regra>(estabelecimento: string | null | undefined, regras: R[]): R | null {
  const e = chaveBusca(estabelecimento)
  if (!e) return null
  let melhor: R | null = null
  for (const r of regras) {
    const p = chaveBusca(r.padrao)
    if (p && e.includes(p) && (!melhor || p.length > chaveBusca(melhor.padrao).length)) melhor = r
  }
  return melhor
}

/**
 * Devolve o id da categoria, ou null. `categorias` são as do usuário (para achar pelo nome).
 * `descricao` (texto cru) também é olhada pelas palavras-chave, porque "IFD*" some do estabelecimento.
 */
export function categorizar(
  l: Pick<Lancamento, 'estabelecimento' | 'descricao' | 'tipo' | 'movimento'> & { entre_contas?: boolean },
  regras: Regra[],
  categorias: CategoriaNome[],
): string | null {
  const porNome = (nome: string) => categorias.find((c) => chaveBusca(c.nome) === chaveBusca(nome))?.id ?? null

  const regra = regraQueBate(l.estabelecimento, regras)
  if (regra) return regra.categoria_id

  if (l.tipo === 'transferencia' || l.entre_contas) return porNome('Transferência entre contas')

  if (l.tipo === 'receita') {
    const t = chaveBusca(`${l.estabelecimento ?? ''} ${l.descricao ?? ''}`)
    if (SALARIO.some((s) => bate(t, s))) return porNome('Salário')
    return porNome('Outras receitas')
  }

  // Pix enviado para pessoa: sem palavra-chave, fica sem categoria (o app pergunta).
  const nome = categoriaPorPalavra(l.estabelecimento ?? '') ?? (l.movimento === 'compra' || l.movimento === 'estorno' ? categoriaPorPalavra(l.descricao ?? '') : null)
  return nome ? porNome(nome) : null
}
