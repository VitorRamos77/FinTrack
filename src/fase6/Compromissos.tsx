import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { brl } from '../lib/formato'
import { diaMes } from '../fase3/util'
import { mesCurto } from '../fase4/util'
import './fase6.css'

type Assinatura = {
  nome: string
  tipo: 'assinatura' | 'mensal'
  valor: number
  anterior: number | null
  aumentou: boolean
  ultima: string
  proxima: string
  cobrancas: number
}
type Parcela = { transacao_id: string; nome: string; valor: number; parcela: number; total: number; restantes: number; falta: number; termina: string }
type Dados = {
  assinaturas: Assinatura[]
  total_mensal: number
  parcelas: Parcela[]
  total_parcelas: number
  meses: { mes: string; valor: number }[]
}

/** Assinaturas (e outras cobranças mensais) e parcelas que ainda vão vencer. */
export function Compromissos() {
  const [d, setD] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [tirada, setTirada] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const { data, error } = await supabase!.rpc('fase6_compromissos')
    if (error) setErro('Não consegui carregar assinaturas e parcelas: ' + error.message)
    else {
      setErro(null)
      setD(data as Dados)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  async function tirar(nome: string) {
    const { error } = await supabase!.from('conferidos').insert({ tipo: 'assinatura', chave: nome })
    if (error) return setErro('Não consegui tirar da lista: ' + error.message)
    setTirada(nome)
    carregar()
  }

  async function desfazer(nome: string) {
    const { error } = await supabase!.from('conferidos').delete().eq('tipo', 'assinatura').eq('chave', nome)
    if (error) return setErro('Não consegui desfazer: ' + error.message)
    setTirada(null)
    carregar()
  }

  if (!d) return erro ? <section className="card error">{erro}</section> : null
  const maior = Math.max(...d.meses.map((m) => m.valor), 1)

  return (
    <>
      <section className="card">
        <h2>Assinaturas</h2>
        {erro && <p className="error small">{erro}</p>}
        {tirada && (
          <p className="notice small" role="status">
            {tirada} saiu da lista.{' '}
            <button className="link inline" onClick={() => desfazer(tirada)}>
              Desfazer
            </button>
          </p>
        )}
        {d.assinaturas.length === 0 ? (
          <p className="muted">
            Nenhuma ainda. Entram aqui os gastos da categoria Assinaturas e o que cobrar o mesmo valor por três meses seguidos.
          </p>
        ) : (
          <>
            <p className="f6-total">
              <strong>{brl(d.total_mensal)}</strong> por mês
            </p>
            <ul className="f6-lista">
              {d.assinaturas.map((a) => (
                <li key={a.nome}>
                  <span className="f6-nome">{a.nome}</span>
                  <b>{brl(a.valor)}</b>
                  <span className="muted small">
                    {a.cobrancas === 1 ? `Primeira cobrança em ${diaMes(a.ultima)}` : `Próxima por volta de ${diaMes(a.proxima)}`}
                    {a.aumentou && <span className="f6-aumento">Subiu, era {brl(a.anterior)}</span>}
                  </span>
                  <button className="link inline" aria-label={`Tirar ${a.nome} da lista`} onClick={() => tirar(a.nome)}>
                    Tirar
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="card">
        <h2>Parcelas</h2>
        {d.parcelas.length === 0 ? (
          <p className="muted">Nenhuma compra parcelada com parcela a vencer.</p>
        ) : (
          <>
            <p className="f6-total">
              <strong>{brl(d.total_parcelas)}</strong> ainda a pagar
            </p>
            <h3>Já comprometido nos próximos meses</h3>
            <ul className="f6-meses">
              {d.meses.map((m) => (
                <li key={m.mes}>
                  <span>{mesCurto(m.mes)}</span>
                  <span className="f6-trilho" aria-hidden="true">
                    <span style={{ width: `${(m.valor / maior) * 100}%` }} />
                  </span>
                  <b>{brl(m.valor)}</b>
                </li>
              ))}
            </ul>
            <h3>Compras</h3>
            <ul className="f6-lista">
              {d.parcelas.map((p) => (
                <li key={p.transacao_id}>
                  <span className="f6-nome">{p.nome}</span>
                  <b>{brl(p.falta)}</b>
                  <span className="muted small">
                    Parcela {p.parcela} de {p.total}, {brl(p.valor)} por mês. Termina em {mesCurto(p.termina, true)}.
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </>
  )
}
