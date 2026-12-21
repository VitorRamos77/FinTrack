const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

/** R$ 1.234,56 (negativos com sinal). */
export const brl = (v: number | string | null | undefined) => moeda.format(Number(v ?? 0))

export const dataCurta = (d: string | Date) =>
  new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

export const dataHora = (d: string | Date) =>
  new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

/** Primeiro instante do mês (hora local) e do mês seguinte, para filtros [inicio, fim). */
export function limitesDoMes(ref = new Date(), deslocamento = 0) {
  const inicio = new Date(ref.getFullYear(), ref.getMonth() + deslocamento, 1)
  const fim = new Date(ref.getFullYear(), ref.getMonth() + deslocamento + 1, 1)
  return { inicio, fim }
}

export const nomeDoMes = (d: Date) => d.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })
