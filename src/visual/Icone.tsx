/** Traços 24x24. As chaves são os nomes gravados em categorias.icone, mais os do menu. */
const TRACOS: Record<string, string> = {
  'tools-kitchen-2': 'M7 3v18M4 3v5a3 3 0 006 0V3M17 21V3c-3 2-4 6-3 10h3',
  'shopping-cart': 'M3 4h2l2.5 11h10L20 7H6M9 20h.01M16 20h.01',
  motorbike: 'M5 13a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM19 13a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM8.5 16.5h4L16 9M13 6h3l3 7M5 13h5l2-3H6',
  car: 'M4 16v-4l2-6h12l2 6v4zM4 12h16M7 16v3M17 16v3',
  'gas-station': 'M5 21V5a2 2 0 012-2h5a2 2 0 012 2v16M3 21h13M5 10h9M14 12h2a2 2 0 012 2v3a1.5 1.5 0 003 0V9l-3-3',
  home: 'M3 11l9-8 9 8M5 10v10h14V10M10 20v-6h4v6',
  bulb: 'M9 16a6 6 0 116 0v2H9zM10 21h4',
  heart: 'M12 20S4 15 4 9a4 4 0 018-1 4 4 0 018 1c0 6-8 11-8 11z',
  school: 'M2 9l10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5M22 9v6',
  confetti: 'M4 7h16v4a2 2 0 000 3v4H4v-4a2 2 0 000-3zM14 7v11',
  'shopping-bag': 'M5 8h14l1 13H4zM8 8V7a4 4 0 018 0v1',
  repeat: 'M4 12V9a3 3 0 013-3h12M16 3l3 3-3 3M20 12v3a3 3 0 01-3 3H5M8 21l-3-3 3-3',
  plane: 'M21 4c-1-1-3-1-4 0l-4 4-9-2-1 1 7 5-3 3H4l-1 1 4 2 2 4 1-1v-3l3-3 5 7 1-1-2-9 4-4c1-1 1-3 0-4z',
  paw: 'M12 12c-3 0-6 4-6 6s2 2 3 2 2-1 3-1 2 1 3 1 3 0 3-2-3-6-6-6zM5 11v.5M9 6v1M15 6v1M19 11v.5',
  gift: 'M4 11h16v10H4zM3 7h18v4H3zM12 7v14M12 7C9 7 7 6 7 4.500S11 2 12 7c1-5 5-4 5-2.500S15 7 12 7z',
  'receipt-tax': 'M5 21V3h14v18l-3-2-2 2-2-2-2 2-2-2zM9 13l6-6M9 7h.01M15 13h.01',
  dots: 'M4 12a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0M10.5 12a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0M17 12a1.5 1.5 0 103 0 1.5 1.5 0 10-3 0',
  cash: 'M3 6h18v12H3zM12 9a3 3 0 100 6 3 3 0 000-6zM6 12h.01M18 12h.01',
  coin: 'M12 3a9 9 0 100 18 9 9 0 000-18zM15 9c-1-2-6-2-6 .5s6 1.500 6 4-5 2.500-6 .5M12 6v12',
  'arrows-exchange': 'M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4',
  etiqueta: 'M4 4h8l8 8-8 8-8-8zM8 8h.01',
  lista: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  alvo: 'M12 3a9 9 0 100 18 9 9 0 000-18zM12 8a4 4 0 100 8 4 4 0 000-8z',
  cofre: 'M4 7h16v12H4zM4 7l12-3v3M16 13h.01',
  fala: 'M4 5h16v11H9l-5 4z',
  ajustes: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5a2 2 0 100 4 2 2 0 000-4zM9 15a2 2 0 100 4 2 2 0 000-4z',
}

export const tracoDe = (nome?: string | null) => TRACOS[nome ?? ''] ?? TRACOS.etiqueta

export function Icone({ nome, tamanho = 22 }: { nome?: string | null; tamanho?: number }) {
  return (
    <svg aria-hidden="true" width={tamanho} height={tamanho} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={tracoDe(nome)} />
    </svg>
  )
}

/** Preto ou branco, o que tiver mais contraste sobre a cor (#rrggbb). */
export function tintaSobre(cor: string) {
  const c = /^#[0-9a-f]{6}$/i.test(cor) ? cor : '#888888'
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return (l + 0.05) / 0.058 > 1.05 / (l + 0.05) ? '#161616' : '#ffffff'
}
