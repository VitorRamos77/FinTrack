import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { brl } from '../lib/formato'
import type { Categoria, Conta } from '../lib/tipos'
import { diaMes, lerValor, paraCampo, type ContaFixaStatus, type Resumo } from './util'

const ROTULO: Record<ContaFixaStatus['status'], string> = {
  paga: 'Paga',
  pendente: 'Pendente',
  atrasada: 'Atrasada',
  inativa: 'Desativada',
}

type Props = {
  resumo: Resumo
  categorias: Categoria[]
  contas: Conta[]
  aoMudar: () => Promise<void>
}

export function ContasFixas({ resumo, categorias, contas, aoMudar }: Props) {
  const [editando, setEditando] = useState<ContaFixaStatus | 'nova' | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState<string | null>(null)
  const fixas = resumo.contas_fixas

  async function marcarPaga(f: ContaFixaStatus) {
    const receita = f.valor > 0
    if (!confirm(`${receita ? 'Marcar como recebida' : 'Marcar como paga'}: ${f.nome} (${brl(Math.abs(f.valor))})? Vou criar um lançamento manual de hoje.`))
      return
    setErro(null)
    setOcupado(f.id)
    const { error } = await supabase!.from('transacoes').insert({
      data: new Date().toISOString(),
      valor: f.valor,
      tipo: receita ? 'receita' : 'despesa',
      descricao: f.nome,
      categoria_id: f.categoria_id,
      conta_id: f.conta_id,
      origem: 'manual',
      conta_fixa_id: f.id,
    })
    setOcupado(null)
    if (error) setErro('Não consegui criar o lançamento: ' + error.message)
    else await aoMudar()
  }

  async function excluir(f: ContaFixaStatus) {
    if (!confirm(`Excluir a conta fixa "${f.nome}"? Os lançamentos já feitos continuam.`)) return
    const { error } = await supabase!.from('contas_fixas').delete().eq('id', f.id)
    if (error) setErro('Não consegui excluir: ' + error.message)
    else {
      setEditando(null)
      await aoMudar()
    }
  }

  const nomeCategoria = (id: string | null) => categorias.find((c) => c.id === id)?.nome
  const nomeConta = (id: string | null) => contas.find((c) => c.id === id)?.nome

  return (
    <section className="card stack">
      <div className="row">
        <h2 className="f3-sem-margem">Contas fixas</h2>
        {editando === null && (
          <button className="ghost" onClick={() => setEditando('nova')}>
            Adicionar
          </button>
        )}
      </div>
      {erro && <p className="error">{erro}</p>}

      {editando === 'nova' && (
        <FormContaFixa
          categorias={categorias}
          contas={contas}
          aoSalvar={async () => {
            setEditando(null)
            await aoMudar()
          }}
          aoCancelar={() => setEditando(null)}
        />
      )}

      {fixas.length === 0 && editando !== 'nova' && (
        <p className="muted">
          Cadastre aluguel, internet, assinaturas, salário… O FinTrack lembra antes do vencimento e marca como paga
          sozinho quando o pagamento aparecer.
        </p>
      )}

      <ul className="lista f3-fixas">
        {fixas.map((f) =>
          editando !== null && editando !== 'nova' && editando.id === f.id ? (
            <li key={f.id}>
              <FormContaFixa
                inicial={f}
                categorias={categorias}
                contas={contas}
                aoSalvar={async () => {
                  setEditando(null)
                  await aoMudar()
                }}
                aoCancelar={() => setEditando(null)}
                aoExcluir={() => excluir(f)}
              />
            </li>
          ) : (
            <li key={f.id} className={f.ativa ? '' : 'muted'}>
              <div className="row">
                <strong>{f.nome}</strong>
                <span className={f.valor > 0 ? 'f3-positivo' : ''}>
                  {f.valor > 0 ? '+ ' : ''}
                  {brl(Math.abs(f.valor))}
                </span>
              </div>
              <div className="row small">
                <span className="muted">
                  vence {diaMes(f.vencimento)}
                  {nomeCategoria(f.categoria_id) && ` · ${nomeCategoria(f.categoria_id)}`}
                  {nomeConta(f.conta_id) && ` · ${nomeConta(f.conta_id)}`}
                </span>
                <span className={`f3-status f3-${f.status}`}>
                  {f.valor > 0 && f.status === 'paga' ? 'Recebida' : ROTULO[f.status]}
                </span>
              </div>
              <div className="botoes">
                {(f.status === 'pendente' || f.status === 'atrasada') && (
                  <button className="ghost" disabled={ocupado === f.id} onClick={() => marcarPaga(f)}>
                    {f.valor > 0 ? 'Marcar como recebida' : 'Marcar como paga'}
                  </button>
                )}
                <button className="ghost" onClick={() => setEditando(f)}>
                  Editar
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
    </section>
  )
}

function FormContaFixa({
  inicial,
  categorias,
  contas,
  aoSalvar,
  aoCancelar,
  aoExcluir,
}: {
  inicial?: ContaFixaStatus
  categorias: Categoria[]
  contas: Conta[]
  aoSalvar: () => Promise<void>
  aoCancelar: () => void
  aoExcluir?: () => void
}) {
  const [nome, setNome] = useState(inicial?.nome ?? '')
  const [receita, setReceita] = useState((inicial?.valor ?? -1) > 0)
  const [valor, setValor] = useState(inicial ? paraCampo(Math.abs(inicial.valor)) : '')
  const [dia, setDia] = useState(inicial ? String(inicial.dia_vencimento) : '')
  const [categoriaId, setCategoriaId] = useState(inicial?.categoria_id ?? '')
  const [contaId, setContaId] = useState(inicial?.conta_id ?? '')
  const [padrao, setPadrao] = useState(inicial?.padrao ?? '')
  const [lembrar, setLembrar] = useState(String(inicial?.lembrar_dias_antes ?? 2))
  const [ativa, setAtiva] = useState(inicial?.ativa ?? true)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const tipoCategoria = receita ? 'receita' : 'despesa'
  const opcoesCategoria = categorias.filter((c) => c.tipo === tipoCategoria || c.id === categoriaId)

  async function enviar(e: FormEvent) {
    e.preventDefault()
    const v = lerValor(valor)
    const d = Number(dia)
    const l = Number(lembrar)
    if (!nome.trim()) return setErro('Dê um nome (ex.: Aluguel).')
    if (!(v > 0)) return setErro('Informe o valor.')
    if (!Number.isInteger(d) || d < 1 || d > 31) return setErro('Dia de vencimento entre 1 e 31.')
    if (!Number.isInteger(l) || l < 0 || l > 31) return setErro('Dias de antecedência entre 0 e 31.')
    setErro(null)
    setOcupado(true)
    const linha = {
      nome: nome.trim(),
      valor: (receita ? 1 : -1) * Math.round(v * 100) / 100,
      dia_vencimento: d,
      categoria_id: categoriaId || null,
      conta_id: contaId || null,
      padrao: padrao.trim() || null,
      lembrar_dias_antes: l,
      ativa,
    }
    const { error } = inicial
      ? await supabase!.from('contas_fixas').update(linha).eq('id', inicial.id)
      : await supabase!.from('contas_fixas').insert(linha)
    setOcupado(false)
    if (error) setErro('Não consegui salvar: ' + error.message)
    else await aoSalvar()
  }

  return (
    <form className="stack f3-form" onSubmit={enviar} noValidate>
      <div className="f3-tipo" role="radiogroup" aria-label="Tipo">
        <button type="button" className={receita ? 'ghost' : ''} onClick={() => setReceita(false)}>
          Conta a pagar
        </button>
        <button type="button" className={receita ? '' : 'ghost'} onClick={() => setReceita(true)}>
          Receita fixa
        </button>
      </div>
      <label>
        Nome
        <input value={nome} placeholder={receita ? 'Salário' : 'Aluguel'} onChange={(e) => setNome(e.target.value)} />
      </label>
      <div className="f3-duas">
        <label>
          Valor (R$)
          <input inputMode="decimal" value={valor} placeholder="1500" onChange={(e) => setValor(e.target.value)} />
        </label>
        <label>
          Dia do vencimento
          <input inputMode="numeric" value={dia} placeholder="10" onChange={(e) => setDia(e.target.value)} />
        </label>
      </div>
      <label>
        Categoria
        <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
          <option value="">— sem categoria —</option>
          {opcoesCategoria.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>
      </label>
      <label>
        Conta
        <select value={contaId} onChange={(e) => setContaId(e.target.value)}>
          <option value="">— qualquer —</option>
          {contas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>
      </label>
      <label>
        Texto que identifica o pagamento
        <input value={padrao} placeholder="ex.: VIVO, ENEL, IMOBILIARIA" onChange={(e) => setPadrao(e.target.value)} />
        <span className="muted small">
          Se um lançamento do mês tiver esse texto, a conta conta como paga. Sem ele, vale o mesmo valor (±5%) e
          categoria perto do vencimento.
        </span>
      </label>
      {!receita && (
        <label>
          Lembrar quantos dias antes
          <input inputMode="numeric" value={lembrar} onChange={(e) => setLembrar(e.target.value)} />
        </label>
      )}
      <label className="f3-check">
        <input type="checkbox" checked={ativa} onChange={(e) => setAtiva(e.target.checked)} />
        Ativa
      </label>
      {erro && <p className="error">{erro}</p>}
      <div className="botoes">
        <button type="submit" disabled={ocupado}>
          {ocupado ? 'Salvando…' : 'Salvar'}
        </button>
        <button type="button" className="ghost" onClick={aoCancelar}>
          Cancelar
        </button>
        {aoExcluir && (
          <button type="button" className="ghost f3-perigo" onClick={aoExcluir}>
            Excluir
          </button>
        )}
      </div>
    </form>
  )
}
