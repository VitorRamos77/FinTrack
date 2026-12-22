import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { supabase } from '../lib/supabase'
import { brl, dataCurta } from '../lib/formato'
import type { Conta } from '../lib/tipos'
import { brlCurto, dataISO, deISO, lerValor, mesCurto, num, useCores } from './util'
import './fase4.css'

type Valor = number | string

type ContaPatrimonio = Pick<Conta, 'id' | 'nome' | 'tipo' | 'instituicao' | 'final_cartao' | 'dia_fechamento' | 'dia_vencimento'> & {
  saldo: Valor
  ultimo_saldo: { data: string; valor: Valor } | null
}

type Patrimonio = { contas: ContaPatrimonio[]; ativos: Valor; dividas: Valor; liquido: Valor }
type PontoEvolucao = { mes: string; ativos: Valor; dividas: Valor; liquido: Valor }

const GRUPOS: { titulo: string; tipos: Conta['tipo'][]; vazio: string }[] = [
  { titulo: 'Contas e dinheiro', tipos: ['corrente', 'dinheiro', 'outro'], vazio: 'Nenhuma conta ainda.' },
  { titulo: 'Investimentos', tipos: ['investimento'], vazio: 'Nenhum investimento cadastrado.' },
  { titulo: 'Cartões — a pagar', tipos: ['cartao'], vazio: 'Nenhum cartão acompanhado.' },
]

export function Patrimonio() {
  const [dados, setDados] = useState<Patrimonio | null>(null)
  const [evolucao, setEvolucao] = useState<PontoEvolucao[]>([])
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const [p, e] = await Promise.all([
      supabase!.rpc('fase4_patrimonio'),
      supabase!.rpc('fase4_evolucao_patrimonio', { p_meses: 12 }),
    ])
    if (p.error || e.error) {
      setErro('Não deu para carregar o patrimônio: ' + (p.error ?? e.error)!.message)
      return
    }
    setErro(null)
    setDados(p.data as Patrimonio)
    setEvolucao((e.data ?? []) as PontoEvolucao[])
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  return (
    <>
      <section className="card">
        <h2>Patrimônio líquido</h2>
        {erro && <p className="error">{erro}</p>}
        {!erro && !dados && <p className="muted">Carregando…</p>}
        {dados && (
          <>
            <p className={'f4-total ' + (num(dados.liquido) < 0 ? 'f4-neg' : '')}>{brl(dados.liquido)}</p>
            <p className="muted small" style={{ margin: 0 }}>
              {brl(dados.ativos)} em contas e investimentos − {brl(dados.dividas)} em cartões
            </p>
          </>
        )}
      </section>

      {dados && evolucao.length >= 2 && <Evolucao pontos={evolucao} />}

      {dados &&
        GRUPOS.map((g) => {
          const contas = dados.contas.filter((c) => g.tipos.includes(c.tipo))
          if (contas.length === 0 && g.tipos[0] === 'cartao') return null
          return (
            <section className="card" key={g.titulo}>
              <h2>{g.titulo}</h2>
              {contas.length === 0 && <p className="muted">{g.vazio}</p>}
              {contas.map((c) => (
                <LinhaConta key={c.id} conta={c} aoSalvar={carregar} />
              ))}
            </section>
          )
        })}

      {dados && <NovaConta aoCriar={carregar} />}
    </>
  )
}

function inicioFatura(diaFechamento: number | null, hoje = new Date()) {
  if (!diaFechamento) return new Date(hoje.getFullYear(), hoje.getMonth(), 1)
  const noMes = (a: number, m: number) => new Date(a, m, Math.min(diaFechamento, new Date(a, m + 1, 0).getDate()))
  const candidato = noMes(hoje.getFullYear(), hoje.getMonth())
  return candidato > hoje ? noMes(hoje.getFullYear(), hoje.getMonth() - 1) : candidato
}

function LinhaConta({ conta, aoSalvar }: { conta: ContaPatrimonio; aoSalvar: () => Promise<void> }) {
  const [editando, setEditando] = useState(false)
  const [texto, setTexto] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  const cartao = conta.tipo === 'cartao'
  const saldo = num(conta.saldo)
  const valorMostrado = cartao ? -saldo : saldo

  async function salvar(e: FormEvent) {
    e.preventDefault()
    const v = lerValor(texto)
    if (v == null) {
      setErro('Digite um valor, por exemplo 1.234,56.')
      return
    }
    setSalvando(true)
    setErro(null)
    const { error } = await supabase!
      .from('saldos')
      .upsert(
        { conta_id: conta.id, data: dataISO(new Date()), valor: cartao ? -v : v, criado_em: new Date().toISOString() },
        { onConflict: 'conta_id,data' },
      )
    setSalvando(false)
    if (error) {
      setErro('Não deu para salvar: ' + error.message)
      return
    }
    setEditando(false)
    await aoSalvar()
  }

  let detalhe: string
  if (cartao) {
    // Com foto do saldo dentro do ciclo, o valor parte dela (do banco: tudo que está a pagar, com parcelas futuras).
    const foto = conta.ultimo_saldo && deISO(conta.ultimo_saldo.data) >= inicioFatura(conta.dia_fechamento) ? conta.ultimo_saldo : null
    detalhe = foto ? `Valor de ${dataCurta(deISO(foto.data))} + compras depois` : `Compras desde ${dataCurta(inicioFatura(conta.dia_fechamento))}`
    if (conta.dia_vencimento) detalhe += ` · vence dia ${conta.dia_vencimento}`
  } else if (conta.ultimo_saldo) {
    detalhe = `Saldo informado em ${dataCurta(deISO(conta.ultimo_saldo.data))}`
    if (conta.tipo !== 'investimento') detalhe += ' + lançamentos depois'
  } else {
    detalhe = conta.tipo === 'investimento' ? 'Saldo ainda não informado' : 'Saldo inicial + lançamentos'
  }

  return (
    <div className="f4-conta">
      <div className="row">
        <div style={{ minWidth: 0 }}>
          <div style={{ overflowWrap: 'anywhere' }}>
            {conta.nome}
            {conta.final_cartao && <span className="muted"> · final {conta.final_cartao}</span>}
          </div>
          <div className="muted small">{detalhe}</div>
        </div>
        <span className={'f4-valor ' + (cartao ? (valorMostrado > 0 ? 'f4-neg' : '') : saldo < 0 ? 'f4-neg' : '')}>
          {brl(valorMostrado)}
        </span>
      </div>
      {!editando && (
        <button
          className="ghost f4-mini"
          onClick={() => {
            setTexto(valorMostrado ? valorMostrado.toFixed(2).replace('.', ',') : '')
            setEditando(true)
          }}
        >
          {cartao ? 'Atualizar fatura' : 'Atualizar saldo'}
        </button>
      )}
      {editando && (
        <form className="f4-form" onSubmit={salvar} noValidate>
          <label>
            {cartao ? 'Valor da fatura aberta hoje' : 'Saldo de hoje'}
            <input
              inputMode="decimal"
              autoFocus
              value={texto}
              onChange={(e) => {
                setTexto(e.target.value)
                setErro(null)
              }}
            />
          </label>
          <button type="submit" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Salvar'}
          </button>
          <button type="button" className="ghost" onClick={() => setEditando(false)}>
            Cancelar
          </button>
          {erro && <p className="error" style={{ flexBasis: '100%' }}>{erro}</p>}
        </form>
      )}
    </div>
  )
}

const SUGESTOES = ['CDB', 'Tesouro Selic', 'Tesouro IPCA+', 'LCI/LCA', 'Ações', 'FIIs', 'Poupança', 'Previdência', 'Cripto']

function NovaConta({ aoCriar }: { aoCriar: () => Promise<void> }) {
  const [aberto, setAberto] = useState(false)
  const [tipo, setTipo] = useState<'investimento' | 'dinheiro'>('investimento')
  const [nome, setNome] = useState('')
  const [valor, setValor] = useState('')
  const [erro, setErro] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)

  async function criar(e: FormEvent) {
    e.preventDefault()
    const v = valor.trim() ? lerValor(valor) : 0
    if (!nome.trim()) {
      setErro('Dê um nome, por exemplo "CDB Inter 2027".')
      return
    }
    if (v == null) {
      setErro('Valor inválido. Use, por exemplo, 1.234,56.')
      return
    }
    setSalvando(true)
    setErro(null)
    const { data, error } = await supabase!
      .from('contas')
      .insert({ nome: nome.trim(), tipo, saldo_inicial: 0 })
      .select('id')
      .single()
    if (!error && data) {
      const r = await supabase!
        .from('saldos')
        .insert({ conta_id: data.id, data: dataISO(new Date()), valor: v, criado_em: new Date().toISOString() })
      if (r.error) setErro('Conta criada, mas o saldo não foi salvo: ' + r.error.message)
    }
    setSalvando(false)
    if (error) {
      setErro('Não deu para criar: ' + error.message)
      return
    }
    setNome('')
    setValor('')
    setAberto(false)
    await aoCriar()
  }

  if (!aberto)
    return (
      <section className="card">
        <button className="ghost" onClick={() => setAberto(true)}>
          + Adicionar investimento ou dinheiro
        </button>
      </section>
    )

  return (
    <section className="card">
      <h2>Nova conta</h2>
      <form className="stack" onSubmit={criar} noValidate>
        <label>
          Tipo
          <select
            className="f4-select"
            value={tipo}
            onChange={(e) => setTipo(e.target.value as 'investimento' | 'dinheiro')}
          >
            <option value="investimento">Investimento (CDB, Tesouro, ações…)</option>
            <option value="dinheiro">Dinheiro (carteira, cofre…)</option>
          </select>
        </label>
        <label>
          Nome
          <input
            list={tipo === 'investimento' ? 'f4-sugestoes' : undefined}
            placeholder={tipo === 'investimento' ? 'Ex.: CDB Inter 2027' : 'Ex.: Carteira'}
            value={nome}
            onChange={(e) => {
              setNome(e.target.value)
              setErro(null)
            }}
          />
          <datalist id="f4-sugestoes">
            {SUGESTOES.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </label>
        <label>
          Valor hoje
          <input
            inputMode="decimal"
            placeholder="0,00"
            value={valor}
            onChange={(e) => {
              setValor(e.target.value)
              setErro(null)
            }}
          />
        </label>
        {tipo === 'investimento' && (
          <p className="muted small" style={{ margin: 0 }}>
            Investimentos não recebem lançamentos: atualize o saldo de vez em quando com “Atualizar saldo”.
          </p>
        )}
        {erro && <p className="error">{erro}</p>}
        <div className="botoes">
          <button type="submit" disabled={salvando}>
            {salvando ? 'Salvando…' : 'Criar'}
          </button>
          <button type="button" className="ghost" onClick={() => setAberto(false)}>
            Cancelar
          </button>
        </div>
      </form>
    </section>
  )
}

function Evolucao({ pontos }: { pontos: PontoEvolucao[] }) {
  const cores = useCores()
  const dados = pontos.map((p) => ({ mes: mesCurto(p.mes, true), liquido: num(p.liquido), ativos: num(p.ativos), dividas: num(p.dividas) }))
  return (
    <section className="card">
      <h2>Evolução</h2>
      <div className="f4-grafico" style={{ height: 200 }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={dados} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={cores.border} />
            <XAxis dataKey="mes" tick={{ fill: cores.muted, fontSize: 11 }} tickLine={false} axisLine={{ stroke: cores.border }} minTickGap={8} />
            <YAxis tickFormatter={(v) => brlCurto(Number(v))} tick={{ fill: cores.muted, fontSize: 11 }} tickLine={false} axisLine={false} width={64} />
            <Tooltip
              contentStyle={{ background: cores.card, border: `1px solid ${cores.border}`, borderRadius: 8 }}
              labelStyle={{ color: cores.fg }}
              formatter={(v, nome) => [brl(Number(v)), nome === 'liquido' ? 'Patrimônio líquido' : String(nome)]}
            />
            <Area type="monotone" dataKey="liquido" stroke={cores.accent} fill={cores.accent} fillOpacity={0.15} strokeWidth={2} isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <p className="muted small" style={{ margin: '4px 0 0' }}>
        Fim de cada mês, calculado com os saldos informados e os lançamentos.
      </p>
    </section>
  )
}
