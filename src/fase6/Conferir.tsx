import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { brl, dataCurta } from '../lib/formato'
import './fase6.css'

type Repetida = { transacao_id: string; nome: string; valor: number; data: string; data_anterior: string }

/** Cobranças que parecem repetidas nos últimos 30 dias. Some quando não há nada a conferir. */
export function Conferir() {
  const [itens, setItens] = useState<Repetida[]>([])
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    supabase!.rpc('fase6_conferir').then(({ data, error }) => {
      if (error) setErro('Não consegui procurar cobranças repetidas: ' + error.message)
      else setItens((data ?? []) as Repetida[])
    })
  }, [])

  async function certo(id: string) {
    const { error } = await supabase!.from('conferidos').insert({ tipo: 'cobranca', chave: id })
    if (error) setErro('Não consegui salvar: ' + error.message)
    else setItens((l) => l.filter((i) => i.transacao_id !== id))
  }

  if (itens.length === 0 && !erro) return null
  return (
    <section className="card largo">
      <h2>Cobrança repetida?</h2>
      {erro && <p className="error small">{erro}</p>}
      <ul className="f6-lista">
        {itens.map((i) => (
          <li key={i.transacao_id}>
            <span className="f6-nome">{i.nome}</span>
            <b>{brl(i.valor)}</b>
            <span className="muted small">Mesmo valor duas vezes em menos de um dia ({dataCurta(i.data)}).</span>
            <button className="link inline" aria-label={`${i.nome}: está certo`} onClick={() => certo(i.transacao_id)}>
              Está certo
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
