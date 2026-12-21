import { useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '../lib/supabase'
import { brl, dataCurta, limitesDoMes, nomeDoMes } from '../lib/formato'
import { brlCurto, dataISO, mesCurto, num, useCores, useEstreito } from './util'
import './fase4.css'

type Valor = number | string

type ForaDoPadrao =
  | { tipo: 'compra'; transacao_id: string; data: string; estabelecimento: string; valor: Valor; normal: Valor | null; texto: string }
  | { tipo: 'categoria'; categoria_id: string; nome: string; cor: string; valor: Valor; normal: Valor; texto: string }

type Resumo = {
  mes: string
  gastos: Valor
  receitas: Valor
  saldo: Valor
  qtd: number
  media_3m: Valor | null
  meses_media: number
  por_categoria: { categoria_id: string | null; nome: string; cor: string; total: Valor }[]
  top_estabelecimentos: { estabelecimento: string; total: Valor; qtd: number }[]
  evolucao: { mes: string; gastos: Valor; receitas: Valor }[]
  fora_do_padrao: ForaDoPadrao[]
}

export function Inicio() {
  const [deslocamento, setDeslocamento] = useState(0)
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const { inicio } = limitesDoMes(new Date(), deslocamento)

  useEffect(() => {
    let ativo = true
    setCarregando(true)
    setErro(null)
    supabase!
      .rpc('fase4_resumo_mes', { inicio: dataISO(limitesDoMes(new Date(), deslocamento).inicio) })
      .then(({ data, error }) => {
        if (!ativo) return
        if (error) setErro('Não deu para carregar o resumo: ' + error.message)
        else setResumo(data as Resumo)
        setCarregando(false)
      })
    return () => {
      ativo = false
    }
  }, [deslocamento])

  const temHistorico = resumo?.evolucao.some((m) => num(m.gastos) !== 0 || num(m.receitas) !== 0) ?? false

  return (
    <>
      <section className="card">
        <div className="row f4-mes">
          <button className="ghost" aria-label="Mês anterior" onClick={() => setDeslocamento((d) => d - 1)}>
            ‹
          </button>
          <h2>{nomeDoMes(inicio)}</h2>
          <button
            className="ghost"
            aria-label="Próximo mês"
            disabled={deslocamento >= 0}
            onClick={() => setDeslocamento((d) => Math.min(0, d + 1))}
          >
            ›
          </button>
        </div>
        {erro && <p className="error">{erro}</p>}
        {!erro && carregando && !resumo && <p className="muted">Carregando…</p>}
        {resumo && <Numeros r={resumo} />}
        {resumo && resumo.qtd === 0 && (
          <p className="muted f4-comparacao">
            {temHistorico
              ? `Nenhum lançamento em ${nomeDoMes(inicio)}.`
              : 'Os gastos aparecem aqui assim que as notificações do banco chegarem.'}
          </p>
        )}
      </section>

      {resumo && resumo.fora_do_padrao.length > 0 && <Fora itens={resumo.fora_do_padrao} />}
      {resumo && resumo.por_categoria.length > 0 && <PorCategoria itens={resumo.por_categoria} />}
      {resumo && resumo.top_estabelecimentos.length > 0 && <TopLugares itens={resumo.top_estabelecimentos} />}
      {resumo && temHistorico && <Evolucao itens={resumo.evolucao} />}
    </>
  )
}

function Numeros({ r }: { r: Resumo }) {
  const gastos = num(r.gastos)
  const saldo = num(r.saldo)
  const media = r.media_3m == null ? null : num(r.media_3m)
  let comparacao: string | null = null
  if (media != null && media > 0 && r.qtd > 0) {
    const pct = Math.round(((gastos - media) / media) * 100)
    const base = r.meses_media >= 3 ? 'dos 3 meses anteriores' : r.meses_media === 1 ? 'do mês anterior com dados' : `dos ${r.meses_media} meses anteriores com dados`
    comparacao =
      pct === 0
        ? `Gastos iguais à média ${base} (${brl(media)}).`
        : `Gastos ${Math.abs(pct)}% ${pct > 0 ? 'acima' : 'abaixo'} da média ${base} (${brl(media)}).`
  }
  return (
    <>
      <div className="f4-numeros">
        <div className="f4-numero">
          <span className="muted small">Gasto</span>
          <strong>{brl(gastos)}</strong>
        </div>
        <div className="f4-numero">
          <span className="muted small">Recebido</span>
          <strong>{brl(r.receitas)}</strong>
        </div>
        <div className="f4-numero">
          <span className="muted small">Saldo</span>
          <strong className={saldo < 0 ? 'f4-neg' : 'f4-pos'}>{brl(saldo)}</strong>
        </div>
      </div>
      {comparacao && (
        <p className={'f4-comparacao ' + (media != null && gastos > media ? 'f4-neg' : 'muted')}>{comparacao}</p>
      )}
    </>
  )
}

function Fora({ itens }: { itens: ForaDoPadrao[] }) {
  return (
    <section className="card">
      <h2>Fora do padrão</h2>
      {itens.map((i) => (
        <div key={i.tipo === 'compra' ? i.transacao_id : i.categoria_id} className="f4-alerta">
          <div>{i.texto}</div>
          {i.tipo === 'compra' && <div className="muted small">{dataCurta(i.data)}</div>}
        </div>
      ))}
    </section>
  )
}

function PorCategoria({ itens }: { itens: Resumo['por_categoria'] }) {
  const cores = useCores()
  const estreito = useEstreito()
  const dados = itens.map((i) => ({ nome: i.nome, total: num(i.total), cor: i.cor }))
  const total = dados.reduce((s, d) => s + d.total, 0)
  return (
    <section className="card">
      <h2>Gastos por categoria</h2>
      <div className="f4-grafico" style={{ height: dados.length * 34 + 16 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={dados} layout="vertical" margin={{ top: 0, right: 8, bottom: 0, left: 0 }} barCategoryGap={6}>
            <XAxis type="number" hide />
            <YAxis
              type="category"
              dataKey="nome"
              width={estreito ? 96 : 140}
              tick={{ fill: cores.fg, fontSize: 12 }}
              tickLine={false}
              axisLine={false}
              interval={0}
            />
            <Tooltip
              cursor={{ fill: cores.border, opacity: 0.4 }}
              contentStyle={{ background: cores.card, border: `1px solid ${cores.border}`, borderRadius: 8 }}
              labelStyle={{ color: cores.fg }}
              formatter={(v) => [`${brl(Number(v))} (${total ? Math.round((Number(v) / total) * 100) : 0}%)`, 'Gasto']}
            />
            <Bar dataKey="total" radius={[0, 4, 4, 0]} isAnimationActive={false}>
              {dados.map((d) => (
                <Cell key={d.nome} fill={d.cor} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <ul className="lista f4-lista small">
        {dados.map((d) => (
          <li key={d.nome}>
            <span className="f4-nome">
              <span className="f4-ponto" style={{ background: d.cor }} />
              {d.nome}
            </span>
            <span className="f4-valor">
              {brl(d.total)} <span className="muted">· {total ? Math.round((d.total / total) * 100) : 0}%</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function TopLugares({ itens }: { itens: Resumo['top_estabelecimentos'] }) {
  return (
    <section className="card">
      <h2>Onde mais gastou</h2>
      <ol className="lista f4-lista">
        {itens.map((i, n) => (
          <li key={i.estabelecimento}>
            <span className="f4-nome">
              <span className="f4-pos-num">{n + 1}.</span>
              {i.estabelecimento}
              <span className="muted small"> · {i.qtd === 1 ? '1 compra' : `${i.qtd} compras`}</span>
            </span>
            <span className="f4-valor">{brl(i.total)}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Evolucao({ itens }: { itens: Resumo['evolucao'] }) {
  const cores = useCores()
  const dados = itens.map((i) => ({ mes: mesCurto(i.mes), Gastos: num(i.gastos), Receitas: num(i.receitas) }))
  return (
    <section className="card">
      <h2>Últimos 6 meses</h2>
      <div className="f4-grafico" style={{ height: 220 }}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={dados} margin={{ top: 8, right: 4, bottom: 0, left: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke={cores.border} />
            <XAxis dataKey="mes" tick={{ fill: cores.muted, fontSize: 12 }} tickLine={false} axisLine={{ stroke: cores.border }} />
            <YAxis
              tickFormatter={(v) => brlCurto(Number(v))}
              tick={{ fill: cores.muted, fontSize: 11 }}
              tickLine={false}
              axisLine={false}
              width={64}
            />
            <Tooltip
              cursor={{ fill: cores.border, opacity: 0.4 }}
              contentStyle={{ background: cores.card, border: `1px solid ${cores.border}`, borderRadius: 8 }}
              labelStyle={{ color: cores.fg }}
              formatter={(v, nome) => [brl(Number(v)), String(nome)]}
            />
            <Bar dataKey="Gastos" fill={cores.danger} radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="Receitas" fill={cores.accent} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="f4-legenda">
        <span style={{ ['--cor' as string]: cores.danger }}>Gastos</span>
        <span style={{ ['--cor' as string]: cores.accent }}>Receitas</span>
      </div>
    </section>
  )
}
