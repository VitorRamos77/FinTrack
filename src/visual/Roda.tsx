import { tintaSobre, tracoDe } from './Icone'

export type Fatia = { id: string; nome: string; cor: string; icone?: string | null; total: number }

const C = 160
const R = 148
const ponto = (volta: number, raio: number) => {
  const a = volta * 2 * Math.PI - Math.PI / 2
  return [C + raio * Math.cos(a), C + raio * Math.sin(a)] as const
}

/** Roda de gastos: cada fatia é uma categoria. Os blocos abaixo dela são os botões para teclado e leitor de tela. */
export function Roda({ fatias, sel, aoEscolher }: { fatias: Fatia[]; sel: string | null; aoEscolher: (id: string) => void }) {
  const total = fatias.reduce((s, f) => s + f.total, 0)
  let inicio = 0
  return (
    <svg className="roda" viewBox="0 0 320 320" role="img" aria-label="Roda de gastos por categoria">
      {fatias.map((f) => {
        const parte = f.total / total
        const meio = inicio + parte / 2
        const [x0, y0] = ponto(inicio, R)
        const [x1, y1] = ponto(inicio + parte, R)
        const [ix, iy] = ponto(meio, parte > 0.999 ? 0 : R * 0.68)
        const [dx, dy] = ponto(meio, 8)
        inicio += parte
        const ligada = sel === f.id
        return (
          <g
            key={f.id}
            onClick={() => aoEscolher(f.id)}
            className="fatia"
            opacity={sel && !ligada ? 0.35 : 1}
            transform={ligada && parte < 0.999 ? `translate(${dx - C} ${dy - C})` : undefined}
          >
            <title>{f.nome}</title>
            {parte > 0.999 ? (
              <circle cx={C} cy={C} r={R} fill={f.cor} />
            ) : (
              <path d={`M${C} ${C}L${x0} ${y0}A${R} ${R} 0 ${parte > 0.5 ? 1 : 0} 1 ${x1} ${y1}Z`} fill={f.cor} stroke="#161616" strokeWidth={3} strokeLinejoin="round" />
            )}
            {parte >= 0.05 && (
              <path
                d={tracoDe(f.icone)}
                transform={`translate(${ix - 14} ${iy - 14}) scale(1.17)`}
                fill="none"
                stroke={tintaSobre(f.cor)}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}
