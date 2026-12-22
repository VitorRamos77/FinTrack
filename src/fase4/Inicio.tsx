import { useEffect, useState } from 'react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '../lib/supabase'
import { brl, dataCurta, limitesDoMes, nomeDoMes } from '../lib/formato'
import { brlCurto, dataISO, mesCurto, num, useCores } from './util'
import { Icone, tintaSobre } from '../visual/Icone'
import { Porquinho } from '../visual/Porquinho'
import { Roda, type Fatia } from '../visual/Roda'
import { Conferir } from '../fase6/Conferir'
import { Fechamento } from '../fase6/Fechamento'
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
  const [icones, setIcones] = useState<Record<string, string | null>>({})
  const { inicio } = limitesDoMes(new Date(), deslocamento)

  useEffect(() => {
    supabase!
      .from('categorias')
      .select('id, icone')
      .then(({ data }) => setIcones(Object.fromEntries((data ?? []).map((c) => [c.id, c.icone]))))
  }, [])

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

  // Na primeira semana do mês, atalho para o mês que acabou de fechar.
  const mesPassado = resumo?.evolucao.at(-2)
  const mostrarFechamento = deslocamento === 0 && new Date().getDate() <= 7 && num(mesPassado?.gastos) > 0

  const mes = nomeDoMes(inicio)
  return (
    <>
      <section className="mes largo">
        <button className="redondo" aria-label="Mês anterior" onClick={() => setDeslocamento((d) => d - 1)}>
          ‹
        </button>
        <h2>{mes}</h2>
        <button
          className="redondo"
          aria-label="Próximo mês"
          disabled={deslocamento >= 0}
          onClick={() => setDeslocamento((d) => Math.min(0, d + 1))}
        >
          ›
        </button>
      </section>
      {erro && <section className="card error largo">{erro}</section>}
      {!erro && !resumo && <section className="card muted largo">{carregando ? 'Carregando…' : 'Sem dados.'}</section>}
      {resumo && (
        <>
          <FalaDoPorquinho r={resumo} mes={mes} atual={deslocamento === 0} temHistorico={temHistorico} />
          {mostrarFechamento && (
            <button className="ghost largo" onClick={() => setDeslocamento(-1)}>
              Ver o fechamento de {nomeDoMes(limitesDoMes(new Date(), -1).inicio)}
            </button>
          )}
          {deslocamento === 0 ? <Conferir /> : <Fechamento key={`fechamento-${resumo.mes}`} mes={resumo.mes} />}
          <Gastos key={resumo.mes} r={resumo} icones={icones} />
          {resumo.fora_do_padrao.length > 0 && <Fora itens={resumo.fora_do_padrao} />}
          {resumo.top_estabelecimentos.length > 0 && <TopLugares itens={resumo.top_estabelecimentos} />}
          {temHistorico && <Evolucao itens={resumo.evolucao} />}
        </>
      )}
    </>
  )
}

/** Diferença dos gastos para a média, em %; null sem base de comparação. */
function contraMedia(r: Resumo) {
  const media = num(r.media_3m)
  return media > 0 && r.qtd > 0 ? Math.round(((num(r.gastos) - media) / media) * 100) : null
}

function FalaDoPorquinho({ r, mes, atual, temHistorico }: { r: Resumo; mes: string; atual: boolean; temHistorico: boolean }) {
  const saldo = num(r.saldo)
  const receitas = num(r.receitas)
  const pct = contraMedia(r)
  let titulo = `Você gastou ${brl(r.gastos)}${atual ? ' até agora' : ''}.`
  let texto = 'Toque em uma fatia da roda para ver a categoria.'
  if (r.qtd === 0) {
    titulo = temHistorico ? `Nada em ${mes}.` : 'Ainda não vi nenhum gasto.'
    texto = temHistorico ? 'Nenhum lançamento neste mês.' : 'Conecte seus bancos em Ajustes para eu começar.'
  } else if (receitas > 0 && saldo < 0) {
    titulo = `Saíram ${brl(-saldo)} a mais do que entrou.`
    texto = atual ? 'Vamos segurar um pouco até o fim do mês?' : 'Esse mês fechou no vermelho.'
  } else if (pct != null && pct > 10) {
    titulo = `Gastos ${pct}% acima da sua média.`
    texto = 'Veja na roda qual categoria pesou mais.'
  } else if (saldo > 0) {
    titulo = `${atual ? 'Estão sobrando' : 'Sobraram'} ${brl(saldo)}!`
    texto = pct != null && pct < 0 ? `E você gastou ${-pct}% menos que a sua média.` : 'Oba, moedinha no cofre.'
  }
  return (
    <section className="fala largo">
      <Porquinho tamanho={112} />
      <div>
        <strong>{titulo}</strong>
        <p>{texto}</p>
      </div>
    </section>
  )
}

const MAX_FATIAS = 7

function Gastos({ r, icones }: { r: Resumo; icones: Record<string, string | null> }) {
  const [sel, setSel] = useState<string | null>(null)
  const [todas, setTodas] = useState(false)
  const saldo = num(r.saldo)
  const itens: Fatia[] = r.por_categoria
    .map((c) => ({ id: c.categoria_id ?? 'sem', nome: c.nome, cor: c.cor, total: num(c.total), icone: c.categoria_id ? icones[c.categoria_id] : null }))
    .filter((c) => c.total > 0)
  const total = itens.reduce((s, c) => s + c.total, 0)
  // Muitas categorias: as menores viram uma fatia só, "Outras".
  const agrupa = itens.length > MAX_FATIAS
  const maiores = agrupa ? itens.slice(0, MAX_FATIAS - 1) : itens
  const resto = agrupa ? itens.slice(MAX_FATIAS - 1) : []
  const outras: Fatia = { id: 'outras', nome: `Outras (${resto.length})`, cor: '#a39e97', icone: 'dots', total: resto.reduce((s, c) => s + c.total, 0) }
  const fatias = agrupa ? [...maiores, outras] : maiores
  const blocos = todas ? itens : fatias
  const escolhida = [...fatias, ...resto].find((c) => c.id === sel)
  const naRoda = resto.some((c) => c.id === sel) ? 'outras' : sel
  const escolher = (id: string) => setSel((s) => (s === id ? null : id))
  const parte = (v: number) => `${total ? Math.round((v / total) * 100) : 0}%`

  const pct = contraMedia(r)
  const base = r.meses_media >= 3 ? 'dos 3 meses anteriores' : r.meses_media === 1 ? 'do mês anterior com dados' : `dos ${r.meses_media} meses anteriores com dados`
  const comparacao =
    pct == null
      ? null
      : pct === 0
        ? `Igual à média ${base} (${brl(r.media_3m)}).`
        : `${Math.abs(pct)}% ${pct > 0 ? 'acima' : 'abaixo'} da média ${base} (${brl(r.media_3m)}).`

  return (
    <>
      {itens.length > 0 && (
        <section className="roda-card">
          <Roda fatias={fatias} sel={naRoda} aoEscolher={escolher} />
          <div className="roda-total" aria-live="polite">
            <span>
              {escolhida ? escolhida.nome : 'Gasto no mês'}
              {escolhida && <small>{parte(escolhida.total)} do total</small>}
            </span>
            <strong>{brl(escolhida ? escolhida.total : r.gastos)}</strong>
          </div>
          {comparacao && <p>{comparacao}</p>}
        </section>
      )}
      <div className="blocos-lado">
        <div className="par">
          <div className="bloco-num">
            <span>Recebido</span>
            <strong>{brl(r.receitas)}</strong>
          </div>
          <div className={'bloco-num ' + (saldo < 0 ? 'falta' : saldo > 0 ? 'sobra' : '')}>
            <span>{saldo < 0 ? 'Faltou' : 'Sobrou'}</span>
            <strong>{brl(Math.abs(saldo))}</strong>
          </div>
        </div>
        {itens.length > 0 && (
          <div className="blocos">
            {blocos.map((c) => (
              <button
                key={c.id}
                className="bloco"
                aria-pressed={sel === c.id}
                style={{ background: c.cor, color: tintaSobre(c.cor) }}
                onClick={() => escolher(c.id)}
              >
                <span className="bloco-topo">
                  <Icone nome={c.icone} tamanho={24} />
                  <b>{parte(c.total)}</b>
                </span>
                <span>
                  <span className="bloco-nome">{c.nome}</span>
                  <b>{brl(c.total)}</b>
                </span>
              </button>
            ))}
          </div>
        )}
        {agrupa && (
          <button className="ghost" onClick={() => setTodas(!todas)}>
            {todas ? 'Mostrar só as maiores' : `Ver todas as ${itens.length} categorias`}
          </button>
        )}
      </div>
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
            <Bar dataKey="Gastos" fill="#ff5a36" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="Receitas" fill="#161616" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="f4-legenda">
        <span style={{ ['--cor' as string]: '#ff5a36' }}>Gastos</span>
        <span style={{ ['--cor' as string]: '#161616' }}>Receitas</span>
      </div>
    </section>
  )
}
