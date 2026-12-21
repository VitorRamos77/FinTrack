// Tipos e utilitários da aba Controle (Fase 3). Dados vêm de public.fase3_resumo_controle.

export type CategoriaResumo = {
  categoria_id: string
  nome: string
  cor: string
  orcamento_id: string | null
  limite: number | null
  gasto: number
  media_3m: number
}

export type ContaFixaStatus = {
  id: string
  nome: string
  valor: number
  dia_vencimento: number
  vencimento: string // AAAA-MM-DD
  categoria_id: string | null
  conta_id: string | null
  padrao: string | null
  lembrar_dias_antes: number
  ativa: boolean
  status: 'paga' | 'pendente' | 'atrasada' | 'inativa'
  transacao_id: string | null
}

export type Previsao = {
  saldo_hoje: number
  contas: { id: string; nome: string; tipo: string; saldo: number; base_data: string | null }[]
  faturas: number
  cartoes: { id: string; nome: string; vencimento: string; fechamento: string; valor: number }[]
  fixas_pendentes: number
  receitas_pendentes: number
  gasto_variavel_periodo: number
  dias_historico: number
  media_diaria: number
  gastos_previstos: number
  sobra: number
}

export type Resumo = {
  hoje: string
  fim_mes: string
  dias_restantes: number
  categorias: CategoriaResumo[]
  contas_fixas: ContaFixaStatus[]
  previsao: Previsao
}

/** "AAAA-MM-DD" → "DD/MM" sem passar por fuso horário. */
export const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

/** "AAAA-MM-DD" → Date local (meio-dia, para não virar o dia anterior). */
export const dataLocal = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`)

/** Aceita "1.234,56", "1234,56" ou "1234.56". NaN se inválido. */
export function lerValor(texto: string): number {
  let t = texto.replace(/\s|R\$/g, '')
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  return t === '' ? NaN : Number(t)
}

/** Número para o campo de texto: 1234.5 → "1234,50". */
export const paraCampo = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(2).replace('.', ','))

/** numeric chega como string do PostgREST/jsonb: converte tudo que for número. */
export function normalizar(r: Resumo): Resumo {
  const n = (v: unknown) => Number(v ?? 0)
  return {
    ...r,
    categorias: r.categorias.map((c) => ({
      ...c,
      limite: c.limite == null ? null : n(c.limite),
      gasto: n(c.gasto),
      media_3m: n(c.media_3m),
    })),
    contas_fixas: r.contas_fixas.map((f) => ({ ...f, valor: n(f.valor) })),
    previsao: {
      ...r.previsao,
      saldo_hoje: n(r.previsao.saldo_hoje),
      contas: r.previsao.contas.map((c) => ({ ...c, saldo: n(c.saldo) })),
      faturas: n(r.previsao.faturas),
      cartoes: r.previsao.cartoes.map((c) => ({ ...c, valor: n(c.valor) })),
      fixas_pendentes: n(r.previsao.fixas_pendentes),
      receitas_pendentes: n(r.previsao.receitas_pendentes),
      gasto_variavel_periodo: n(r.previsao.gasto_variavel_periodo),
      media_diaria: n(r.previsao.media_diaria),
      gastos_previstos: n(r.previsao.gastos_previstos),
      sobra: n(r.previsao.sobra),
    },
  }
}
