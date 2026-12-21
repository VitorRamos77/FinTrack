import { useEffect, useState } from 'react'

/** numeric do Postgres chega como string ou number. */
export const num = (v: number | string | null | undefined) => Number(v ?? 0)

/** 'AAAA-MM-DD' na hora local (o app roda no Brasil). */
export function dataISO(d: Date) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Date local a partir de 'AAAA-MM-DD' (sem cair no dia anterior por causa do fuso). */
export function deISO(s: string) {
  const [a, m, d] = s.slice(0, 10).split('-').map(Number)
  return new Date(a, m - 1, d || 1)
}

/** "dez" / "dez/25" para eixos de gráfico. */
export function mesCurto(s: string, comAno = false) {
  const d = deISO(s)
  const m = d.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')
  return comAno ? `${m}/${String(d.getFullYear()).slice(2)}` : m
}

/** R$ sem centavos para eixos: "R$ 1,2 mil". */
export function brlCurto(v: number) {
  const a = Math.abs(v)
  const s = v < 0 ? '-' : ''
  if (a >= 1_000_000) return `${s}R$ ${(a / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`
  if (a >= 1_000) return `${s}R$ ${(a / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`
  return `${s}R$ ${Math.round(a)}`
}

/** "1.234,56" ou "1234.56" -> 1234.56; null se inválido. */
export function lerValor(texto: string): number | null {
  let t = texto.trim().replace(/^R\$\s*/i, '').replace(/\s/g, '')
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  const n = Number(t)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

type Cores = { accent: string; danger: string; muted: string; border: string; fg: string; card: string }

function lerCores(): Cores {
  const s = getComputedStyle(document.documentElement)
  const v = (n: string, padrao: string) => s.getPropertyValue(n).trim() || padrao
  return {
    accent: v('--accent', '#1f7a5c'),
    danger: v('--danger', '#b42318'),
    muted: v('--muted', '#6b7280'),
    border: v('--border', '#e3e5e9'),
    fg: v('--fg', '#16181d'),
    card: v('--card', '#ffffff'),
  }
}

/** Cores do tema (claro/escuro) para os gráficos, que não leem variáveis CSS. */
export function useCores() {
  const [cores, setCores] = useState(lerCores)
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)')
    const mudar = () => setCores(lerCores())
    mq.addEventListener('change', mudar)
    return () => mq.removeEventListener('change', mudar)
  }, [])
  return cores
}

/** true em telas estreitas (celular). */
export function useEstreito(limite = 520) {
  const [estreito, setEstreito] = useState(() => innerWidth < limite)
  useEffect(() => {
    const mudar = () => setEstreito(innerWidth < limite)
    addEventListener('resize', mudar)
    return () => removeEventListener('resize', mudar)
  }, [limite])
  return estreito
}
