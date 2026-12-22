import desenho from './porquinho.svg'

/** Mascote do FinTrack: o cofrinho. Decorativo, então o leitor de tela pula. */
export function Porquinho({ tamanho = 96 }: { tamanho?: number }) {
  return <img className="porquinho" src={desenho} alt="" width={tamanho} height={tamanho} />
}
