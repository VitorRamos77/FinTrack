import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { brl } from '../lib/formato'
import { deISO } from '../fase4/util'
import './fase6.css'

type Cat = { nome: string; total: number; anterior: number }
type Dados = { mes: string; gastos: number; gastos_ant: number; subiu: Cat | null; caiu: Cat | null }

/** Fechamento de um mês que já acabou, comparado com o anterior. */
export function Fechamento({ mes }: { mes: string }) {
  const [d, setD] = useState<Dados | null>(null)
  const [erro, setErro] = useState<string | null>(null)

  useEffect(() => {
    let ativo = true
    supabase!.rpc('fase6_fechamento', { inicio: mes }).then(({ data, error }) => {
      if (!ativo) return
      if (error) setErro('Não consegui comparar com o mês anterior: ' + error.message)
      else setD(data as Dados)
    })
    return () => {
      ativo = false
    }
  }, [mes])

  if (erro) return <section className="card error largo">{erro}</section>
  if (!d || (d.gastos === 0 && d.gastos_ant === 0)) return null
  const m = deISO(d.mes)
  const nome = (x: Date) => x.toLocaleDateString('pt-BR', { month: 'long' })
  const antes = nome(new Date(m.getFullYear(), m.getMonth() - 1, 1))
  const dif = d.gastos - d.gastos_ant
  const pct = d.gastos_ant > 0 ? Math.round((dif / d.gastos_ant) * 100) : null

  return (
    <section className="card largo">
      <h2>Fechamento de {nome(m)}</h2>
      {pct == null ? (
        <p className="muted">Não há gastos em {antes} para comparar.</p>
      ) : (
        <ul className="f6-lista">
          <li>
            <span>{pct === 0 ? `Gastos iguais aos de ${antes}` : `Gastos ${Math.abs(pct)}% ${pct > 0 ? 'maiores' : 'menores'} que em ${antes}`}</span>
            <b className={dif > 0 ? 'f6-mais' : 'f6-menos'}>{sinal(dif)}</b>
            <span className="muted small">
              De {brl(d.gastos_ant)} para {brl(d.gastos)}.
            </span>
          </li>
          {d.subiu && <Mudou rotulo="O que mais subiu" c={d.subiu} />}
          {d.caiu && <Mudou rotulo="O que mais caiu" c={d.caiu} />}
        </ul>
      )}
    </section>
  )
}

const sinal = (v: number) => (v > 0 ? '+' : '') + brl(v)

function Mudou({ rotulo, c }: { rotulo: string; c: Cat }) {
  const dif = c.total - c.anterior
  return (
    <li>
      <span>
        {rotulo}: <b>{c.nome}</b>
      </span>
      <b className={dif > 0 ? 'f6-mais' : 'f6-menos'}>{sinal(dif)}</b>
      <span className="muted small">
        De {brl(c.anterior)} para {brl(c.total)}.
      </span>
    </li>
  )
}
