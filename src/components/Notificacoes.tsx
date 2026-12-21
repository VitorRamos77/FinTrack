import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { nomeDoApp } from '../lib/native'

type Notificacao = {
  id: number
  pacote: string
  titulo: string | null
  texto: string | null
  texto_grande: string | null
  postada_em: string
}

/** Lista das notificações cruas que chegaram ao servidor (de qualquer aparelho). */
export function Notificacoes() {
  const [itens, setItens] = useState<Notificacao[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase!
      .from('notificacoes_brutas')
      .select('id, pacote, titulo, texto, texto_grande, postada_em')
      .order('postada_em', { ascending: false })
      .limit(50)
    if (error) setErro(error.message)
    else {
      setErro(null)
      setItens(data)
    }
  }, [])

  useEffect(() => {
    carregar()
    const onVisivel = () => document.visibilityState === 'visible' && carregar()
    document.addEventListener('visibilitychange', onVisivel)
    const t = setInterval(carregar, 20000)
    return () => {
      document.removeEventListener('visibilitychange', onVisivel)
      clearInterval(t)
    }
  }, [carregar])

  async function apagar(id: number) {
    if (!confirm('Apagar esta notificação?')) return
    const { error } = await supabase!.from('notificacoes_brutas').delete().eq('id', id)
    if (error) setErro(error.message)
    else setItens((xs) => xs?.filter((x) => x.id !== id) ?? null)
  }

  return (
    <section className="card">
      <header className="row">
        <h2>Notificações recebidas</h2>
        <button className="ghost" onClick={carregar}>
          Atualizar
        </button>
      </header>
      <p className="muted small">
        Texto cru, como o banco mandou. Na Fase 2 elas viram lançamentos com valor, lugar e categoria.
      </p>
      {erro && <p className="error">{erro}</p>}
      {itens === null && !erro && <p className="muted">Carregando…</p>}
      {itens?.length === 0 && (
        <p className="muted">Nenhuma ainda. Faça uma compra ou um Pix e ela aparece aqui em alguns segundos.</p>
      )}
      <ul className="lista notifs">
        {itens?.map((n) => (
          <li key={n.id}>
            <div className="row">
              <strong>{nomeDoApp(n.pacote)}</strong>
              <span className="muted small">
                {new Date(n.postada_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}
              </span>
            </div>
            {n.titulo && <div>{n.titulo}</div>}
            <div className="muted">{n.texto_grande ?? n.texto}</div>
            <button className="link inline" onClick={() => apagar(n.id)}>
              apagar
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
