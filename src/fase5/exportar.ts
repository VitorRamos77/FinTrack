import type { Row } from 'write-excel-file/browser'
import { supabase } from '../lib/supabase'

export type LinhaExport = {
  data: string
  descricao: string
  estabelecimento: string
  categoria: string
  conta: string
  valor: number
  tipo: string
  parcela: string
  origem: string
  ignorada: boolean
}

type Bruta = {
  data: string
  descricao: string | null
  estabelecimento: string | null
  valor: number | string
  tipo: string
  parcela_atual: number | null
  parcelas_total: number | null
  origem: string
  ignorada: boolean
  categorias: { nome: string } | null
  contas: { nome: string } | null
}

const TIPOS: Record<string, string> = { despesa: 'Despesa', receita: 'Receita', transferencia: 'Transferência' }
const ORIGENS: Record<string, string> = { notificacao: 'Notificação', manual: 'Manual', importacao: 'Importação' }

const dataBR = (iso: string) =>
  new Date(iso).toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).replace(',', '')

/** Transações em [inicio, fim) — datas locais AAAA-MM-DD, fim exclusivo. */
export async function buscarParaExportar(inicio: string, fimExclusivo: string, incluirIgnoradas: boolean) {
  const linhas: LinhaExport[] = []
  const pagina = 1000
  for (let de = 0; ; de += pagina) {
    let q = supabase!
      .from('transacoes')
      .select(
        'data, descricao, estabelecimento, valor, tipo, parcela_atual, parcelas_total, origem, ignorada, categorias(nome), contas(nome)',
      )
      .gte('data', `${inicio}T00:00:00-03:00`)
      .lt('data', `${fimExclusivo}T00:00:00-03:00`)
      .order('data')
      .range(de, de + pagina - 1)
    if (!incluirIgnoradas) q = q.eq('ignorada', false)
    const { data, error } = await q
    if (error) throw new Error(error.message)
    for (const t of data as unknown as Bruta[]) {
      linhas.push({
        data: dataBR(t.data),
        descricao: t.descricao ?? '',
        estabelecimento: t.estabelecimento ?? '',
        categoria: t.categorias?.nome ?? '',
        conta: t.contas?.nome ?? '',
        valor: Number(t.valor),
        tipo: TIPOS[t.tipo] ?? t.tipo,
        parcela: t.parcelas_total ? `${t.parcela_atual ?? '?'}/${t.parcelas_total}` : '',
        origem: ORIGENS[t.origem] ?? t.origem,
        ignorada: t.ignorada,
      })
    }
    if (data.length < pagina || de > 200_000) break
  }
  return linhas
}

const CABECALHO = ['Data', 'Descrição', 'Estabelecimento', 'Categoria', 'Conta', 'Valor', 'Tipo', 'Parcela', 'Origem']

function colunas(l: LinhaExport, comIgnorada: boolean) {
  const base = [l.data, l.descricao, l.estabelecimento, l.categoria, l.conta, l.valor, l.tipo, l.parcela, l.origem]
  return comIgnorada ? [...base, l.ignorada ? 'Sim' : ''] : base
}

export async function gerarXlsx(linhas: LinhaExport[], comIgnorada: boolean): Promise<Blob> {
  const cab = comIgnorada ? [...CABECALHO, 'Ignorada'] : CABECALHO
  const dados: Row[] = [
    cab.map((c) => ({ value: c, fontWeight: 'bold' as const })),
    ...linhas.map((l) =>
      colunas(l, comIgnorada).map((v, i) => (i === 5 ? { value: v as number, type: Number, format: '#,##0.00' } : { value: String(v) })),
    ),
  ]
  const larguras = [16, 30, 24, 18, 18, 12, 14, 9, 13, 9]
  // Carrega a lib só quando precisa (deixa o app mais leve).
  const { default: writeXlsxFile } = await import('write-excel-file/browser')
  return writeXlsxFile(dados, { columns: cab.map((_, i) => ({ width: larguras[i] })), sheet: 'Transações' }).toBlob()
}

/** CSV no padrão brasileiro: separador ";" e vírgula decimal (abre certo no Excel em pt-BR). */
export function gerarCsv(linhas: LinhaExport[], comIgnorada: boolean): Blob {
  const esc = (v: string) => (/[";\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const cab = comIgnorada ? [...CABECALHO, 'Ignorada'] : CABECALHO
  const corpo = linhas.map((l) =>
    colunas(l, comIgnorada)
      .map((v, i) => (i === 5 ? (v as number).toFixed(2).replace('.', ',') : esc(String(v))))
      .join(';'),
  )
  // BOM para o Excel reconhecer UTF-8 (acentos).
  return new Blob(['\uFEFF' + [cab.join(';'), ...corpo].join('\r\n')], { type: 'text/csv;charset=utf-8' })
}

export function baixar(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

/** true quando o compartilhamento de arquivos foi aberto; false quando o aparelho não suporta. */
export async function compartilhar(blob: Blob, nome: string): Promise<boolean> {
  const tipo = nome.endsWith('.csv')
    ? 'text/csv'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  const arquivo = new File([blob], nome, { type: tipo })
  if (!navigator.share || !navigator.canShare?.({ files: [arquivo] })) return false
  await navigator.share({ files: [arquivo], title: nome })
  return true
}
