export type Humor = 'feliz' | 'normal' | 'preocupado' | 'dormindo'

const ROTULO: Record<Humor, string> = {
  feliz: 'Porquinho feliz, com uma moeda entrando no cofrinho',
  normal: 'Porquinho tranquilo',
  preocupado: 'Porquinho preocupado',
  dormindo: 'Porquinho dormindo',
}

/** Mascote do FinTrack: um cofrinho que muda de cara conforme o mês. */
export function Porquinho({ humor = 'normal', tamanho = 96, enfeite = false }: { humor?: Humor; tamanho?: number; enfeite?: boolean }) {
  const traco = { fill: 'none', stroke: '#161616', strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const
  return (
    <svg
      className={`porquinho ${humor}`}
      viewBox="0 0 120 120"
      width={tamanho}
      height={tamanho}
      {...(enfeite ? { 'aria-hidden': true } : { role: 'img', 'aria-label': ROTULO[humor] })}
    >
      {humor === 'feliz' && (
        <g className="moeda">
          <circle cx="60" cy="15" r="12" fill="#f2a600" />
          <circle cx="60" cy="15" r="7.5" fill="none" stroke="#a86f00" strokeWidth="2.5" />
        </g>
      )}
      {/* rabinho e patas */}
      <path d="M107 70c8 0 9-9 3-9-5 0-5 8 2 10" {...traco} stroke="#e86f8c" />
      <path d="M31 96h18v14a4 4 0 0 1-4 4H35a4 4 0 0 1-4-4zM71 96h18v14a4 4 0 0 1-4 4H75a4 4 0 0 1-4-4z" fill="#e86f8c" />
      {/* corpo */}
      <ellipse cx="60" cy="68" rx="48" ry="39" fill="#ff9fb4" />
      <path d="M14 79c5 16 23 28 46 28s41-12 46-28c-9 11-26 17-46 17s-37-6-46-17z" fill="#f58aa3" />
      {/* orelhas */}
      <path d="M22 48c-5-12-4-22 0-26 9 0 20 6 25 14zM98 48c5-12 4-22 0-26-9 0-20 6-25 14z" fill="#ff9fb4" />
      <path d="M26 42c-3-7-3-12-1-14 5 1 11 4 14 8zM94 42c3-7 3-12 1-14-5 1-11 4-14 8z" fill="#e86f8c" />
      {/* fenda do cofrinho */}
      <rect x="45" y="32" width="30" height="6" rx="3" fill="#161616" />
      {/* olhos */}
      {humor === 'dormindo' ? (
        <path d="M31 60c3 4 9 4 12 0M77 60c3 4 9 4 12 0" {...traco} />
      ) : humor === 'feliz' ? (
        <path d="M31 61c2-7 10-7 12 0M77 61c2-7 10-7 12 0" {...traco} />
      ) : (
        <g className="olhos">
          <circle cx="37" cy="59" r="5.5" fill="#161616" />
          <circle cx="83" cy="59" r="5.5" fill="#161616" />
          <circle cx="39" cy="57" r="1.8" fill="#fff" />
          <circle cx="85" cy="57" r="1.8" fill="#fff" />
        </g>
      )}
      {humor === 'preocupado' && (
        <>
          <path d="M29 50l12-5M91 50l-12-5" {...traco} strokeWidth={3.5} />
          <path d="M101 38c5 7 6 13 0 13s-5-6 0-13z" fill="#338ced" />
        </>
      )}
      {humor === 'feliz' && (
        <g fill="#e86f8c">
          <ellipse cx="28" cy="72" rx="6" ry="4" />
          <ellipse cx="92" cy="72" rx="6" ry="4" />
        </g>
      )}
      {/* focinho e boca */}
      <ellipse cx="60" cy="71" rx="17" ry="12" fill="#e86f8c" />
      <ellipse cx="54" cy="71" rx="3" ry="4.5" fill="#161616" />
      <ellipse cx="66" cy="71" rx="3" ry="4.5" fill="#161616" />
      <path
        d={humor === 'preocupado' ? 'M53 94c4-4 10-4 14 0' : humor === 'feliz' ? 'M50 89c5 8 15 8 20 0' : 'M54 90c4 3 8 3 12 0'}
        {...traco}
        strokeWidth={3.5}
      />
      {humor === 'dormindo' && <path d="M94 20h9l-9 10h9M108 6h7l-7 8h7" {...traco} strokeWidth={3} />}
    </svg>
  )
}
