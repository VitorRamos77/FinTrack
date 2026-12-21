// Utilidades compartilhadas pelas telas da Fase 2.
import type { Categoria, Conta, Transacao } from '../lib/tipos'

export type ContaF2 = Conta & { decidida?: boolean }
export type TransacaoF2 = Transacao & { duplicada_de?: string | null }

/** "1.234,56", "42,9", "42.90" -> número (ou null). */
export function lerValorDigitado(s: string): number | null {
  let t = s.trim().replace(/\s|R\$/g, '')
  if (!t) return null
  const negativo = t.startsWith('-')
  t = t.replace(/^[-+]/, '')
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  if (!Number.isFinite(n)) return null
  return negativo ? -n : n
}

/** Número -> "1234,56" para editar. */
export const valorParaEditar = (v: number | string) => Math.abs(Number(v)).toFixed(2).replace('.', ',')

/** Data local "AAAA-MM-DD". */
export function diaLocal(d: string | Date) {
  const x = new Date(d)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`
}

/** "AAAA-MM-DD" (local) -> ISO ao meio-dia, para não trocar de dia com o fuso. */
export const diaParaIso = (dia: string, horaDe?: string) => {
  const [a, m, d] = dia.split('-').map(Number)
  const ref = horaDe ? new Date(horaDe) : null
  const x = ref ? new Date(a, m - 1, d, ref.getHours(), ref.getMinutes(), ref.getSeconds()) : new Date(a, m - 1, d, 12)
  return x.toISOString()
}

export const nomeDaInstituicao = (i: string | null) =>
  i === 'inter' ? 'Inter' : i === 'bb' ? 'Banco do Brasil' : i === 'samsung_wallet' ? 'Samsung Wallet' : i || 'Manual'

export const TIPOS_CONTA: { id: Conta['tipo']; nome: string }[] = [
  { id: 'cartao', nome: 'Cartão' },
  { id: 'corrente', nome: 'Conta corrente' },
  { id: 'investimento', nome: 'Investimento' },
  { id: 'dinheiro', nome: 'Dinheiro' },
  { id: 'outro', nome: 'Outro' },
]

export const TIPOS_CATEGORIA: { id: Categoria['tipo']; nome: string }[] = [
  { id: 'despesa', nome: 'Despesa' },
  { id: 'receita', nome: 'Receita' },
  { id: 'transferencia', nome: 'Transferência' },
]

export function ordenarCategorias(cs: Categoria[]) {
  const ordem = { despesa: 0, receita: 1, transferencia: 2 }
  return [...cs].sort((a, b) => ordem[a.tipo] - ordem[b.tipo] || a.nome.localeCompare(b.nome, 'pt-BR'))
}
