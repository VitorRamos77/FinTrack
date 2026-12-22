import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Porquinho } from '../visual/Porquinho'
import { supabase } from '../lib/supabase'
import { brl, limitesDoMes, nomeDoMes } from '../lib/formato'
import type { Categoria, RegraCategoria } from '../lib/tipos'
import { normalizarEstabelecimento } from '../../supabase/functions/_shared/parser.ts'
import { categoriaPorPalavra, chaveBusca, regraQueBate } from '../../supabase/functions/_shared/categorizar.ts'
import {
  diaLocal,
  diaParaIso,
  lerValorDigitado,
  ordenarCategorias,
  valorParaEditar,
  type ContaF2,
  type TransacaoF2,
} from './comum'
import './fase2.css'

const SEM = '__sem__'

/** Aba "Lançamentos": o mês, dia a dia, com edição, lançamento manual e filtros. */
export function Lancamentos() {
  const [desloc, setDesloc] = useState(0)
  const [itens, setItens] = useState<TransacaoF2[] | null>(null)
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [contas, setContas] = useState<ContaF2[]>([])
  const [regras, setRegras] = useState<RegraCategoria[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [fCat, setFCat] = useState('')
  const [fConta, setFConta] = useState('')
  const [busca, setBusca] = useState('')
  const [editando, setEditando] = useState<string | null>(null)
  const [novo, setNovo] = useState(false)

  const { inicio, fim } = useMemo(() => limitesDoMes(new Date(), desloc), [desloc])

  const carregar = useCallback(async () => {
    const [t, c, k, r] = await Promise.all([
      supabase!
        .from('transacoes')
        .select('*')
        .gte('data', inicio.toISOString())
        .lt('data', fim.toISOString())
        .order('data', { ascending: false })
        .limit(2000),
      supabase!.from('categorias').select('id, nome, tipo, cor, icone'),
      supabase!.from('contas').select('*').order('nome'),
      supabase!.from('regras_categoria').select('id, padrao, categoria_id'),
    ])
    const e = t.error ?? c.error ?? k.error ?? r.error
    if (e) {
      setErro(e.message)
      return
    }
    setErro(null)
    setItens(t.data as TransacaoF2[])
    setCategorias(ordenarCategorias(c.data as Categoria[]))
    setContas(k.data as ContaF2[])
    setRegras(r.data as RegraCategoria[])
  }, [inicio, fim])

  useEffect(() => {
    setItens(null)
    carregar()
    const onVisivel = () => document.visibilityState === 'visible' && carregar()
    document.addEventListener('visibilitychange', onVisivel)
    return () => document.removeEventListener('visibilitychange', onVisivel)
  }, [carregar])

  const catPorId = useMemo(() => new Map(categorias.map((c) => [c.id, c])), [categorias])
  const contaPorId = useMemo(() => new Map(contas.map((c) => [c.id, c])), [contas])

  const filtrados = useMemo(() => {
    const q = chaveBusca(busca)
    return (itens ?? []).filter((t) => {
      if (fCat === SEM ? t.categoria_id : fCat && t.categoria_id !== fCat) return false
      if (fConta && t.conta_id !== fConta) return false
      if (q && !chaveBusca(`${t.estabelecimento ?? ''} ${t.descricao ?? ''}`).includes(q)) return false
      return true
    })
  }, [itens, fCat, fConta, busca])

  const totais = useMemo(() => {
    let gastos = 0
    let entradas = 0
    for (const t of filtrados) {
      if (t.ignorada) continue
      const v = Number(t.valor)
      if (t.tipo === 'despesa') gastos -= v
      else if (t.tipo === 'receita') entradas += v
    }
    return { gastos, entradas, saldo: entradas - gastos }
  }, [filtrados])

  const porDia = useMemo(() => {
    const m = new Map<string, TransacaoF2[]>()
    for (const t of filtrados) {
      const d = diaLocal(t.data)
      m.set(d, [...(m.get(d) ?? []), t])
    }
    return [...m.entries()]
  }, [filtrados])

  const semCategoria = (itens ?? []).filter((t) => !t.categoria_id && !t.ignorada && t.tipo !== 'transferencia').length

  return (
    <section className="card">
      <header className="row f2-mes">
        <button className="ghost" onClick={() => setDesloc(desloc - 1)} aria-label="Mês anterior">
          ‹
        </button>
        <h2>{nomeDoMes(inicio)}</h2>
        <button className="ghost" onClick={() => setDesloc(desloc + 1)} aria-label="Próximo mês">
          ›
        </button>
      </header>

      <div className="f2-totais">
        <div>
          <span className="muted small">Gastos</span>
          <strong>{brl(totais.gastos)}</strong>
        </div>
        <div>
          <span className="muted small">Entradas</span>
          <strong>{brl(totais.entradas)}</strong>
        </div>
        <div>
          <span className="muted small">Saldo</span>
          <strong>{brl(totais.saldo)}</strong>
        </div>
      </div>
      <p className="muted small">Lançamentos ignorados e transferências entre contas ficam fora dos totais.</p>

      <div className="botoes">
        <button onClick={() => setNovo(!novo)}>{novo ? 'Fechar' : '+ Lançar na mão'}</button>
        {semCategoria > 0 && (
          <button className="ghost" onClick={() => setFCat(fCat === SEM ? '' : SEM)}>
            {fCat === SEM ? 'Ver todos' : `${semCategoria} sem categoria`}
          </button>
        )}
      </div>

      {novo && (
        <NovoLancamento
          categorias={categorias}
          contas={contas}
          regras={regras}
          onPronto={(msg) => {
            setNovo(false)
            setAviso(msg)
            carregar()
          }}
        />
      )}

      <div className="f2-filtros">
        <select value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Filtrar por categoria">
          <option value="">Todas as categorias</option>
          <option value={SEM}>Sem categoria</option>
          {categorias.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>
        <select value={fConta} onChange={(e) => setFConta(e.target.value)} aria-label="Filtrar por conta">
          <option value="">Todas as contas</option>
          {contas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>
        <input type="search" placeholder="Buscar (loja, pessoa, descrição)" value={busca} onChange={(e) => setBusca(e.target.value)} />
      </div>

      {erro && <p className="error">{erro}</p>}
      {aviso && <p className="notice">{aviso}</p>}
      {itens === null && !erro && <p className="muted">Carregando…</p>}
      {itens !== null && filtrados.length === 0 && (
        <p className="muted vazio">
          {itens.length === 0 && <Porquinho humor="dormindo" tamanho={110} enfeite />}
          {itens.length === 0
            ? 'Nenhum lançamento neste mês. As compras avisadas pelo banco aparecem aqui sozinhas.'
            : 'Nada com esses filtros.'}
        </p>
      )}

      {porDia.map(([dia, lista]) => {
        const totalDia = lista.filter((t) => !t.ignorada && t.tipo !== 'transferencia').reduce((s, t) => s + Number(t.valor), 0)
        return (
          <div key={dia}>
            <div className="f2-dia">
              <span>{new Date(`${dia}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</span>
              <span>{brl(totalDia)}</span>
            </div>
            <ul className="f2-itens">
              {lista.map((t) =>
                editando === t.id ? (
                  <li key={t.id}>
                    <Editor
                      t={t}
                      categorias={categorias}
                      contas={contas}
                      onFechar={(msg) => {
                        setEditando(null)
                        if (msg) setAviso(msg)
                        carregar()
                      }}
                    />
                  </li>
                ) : (
                  <Item key={t.id} t={t} cat={catPorId.get(t.categoria_id ?? '')} conta={contaPorId.get(t.conta_id ?? '')} onClick={() => setEditando(t.id)} />
                ),
              )}
            </ul>
          </div>
        )
      })}
    </section>
  )
}

function Item({ t, cat, conta, onClick }: { t: TransacaoF2; cat?: Categoria; conta?: ContaF2; onClick: () => void }) {
  const v = Number(t.valor)
  return (
    <li className={`f2-item${t.ignorada ? ' ignorada' : ''}`} onClick={onClick} title="Toque para editar">
      <span className="f2-nome">{t.estabelecimento || t.descricao || 'Sem descrição'}</span>
      <span className={`f2-valor${v > 0 ? ' entrada' : ''}`}>{brl(v)}</span>
      <span className="f2-detalhe">
        {cat ? (
          <span className="f2-cat">
            <span className="f2-bolinha" style={{ background: cat.cor }} />
            {cat.nome}
          </span>
        ) : (
          t.tipo !== 'transferencia' && <span className="f2-semcat">sem categoria</span>
        )}
        {conta && <span>{conta.nome}</span>}
        {t.parcelas_total && (
          <span>
            parcela {t.parcela_atual ?? 1}/{t.parcelas_total}
          </span>
        )}
        {t.origem === 'manual' && <span>manual</span>}
        {t.externo_id && !t.externo_ausente && <span>✓ banco</span>}
        {t.ignorada && <span>{t.duplicada_de ? 'repetido (outra notificação)' : t.externo_ausente ? 'cancelado no banco' : 'ignorado'}</span>}
        <span>{new Date(t.data).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>
      </span>
    </li>
  )
}

function Editor({
  t,
  categorias,
  contas,
  onFechar,
}: {
  t: TransacaoF2
  categorias: Categoria[]
  contas: ContaF2[]
  onFechar: (msg?: string) => void
}) {
  const [categoria, setCategoria] = useState(t.categoria_id ?? '')
  const [valor, setValor] = useState(valorParaEditar(t.valor))
  const [saida, setSaida] = useState(Number(t.valor) <= 0)
  const [descricao, setDescricao] = useState(t.descricao ?? '')
  const [estabelecimento, setEstabelecimento] = useState(t.estabelecimento ?? '')
  const [conta, setConta] = useState(t.conta_id ?? '')
  const [dia, setDia] = useState(diaLocal(t.data))
  const [ignorada, setIgnorada] = useState(t.ignorada)
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    const n = lerValorDigitado(valor)
    if (n === null || n === 0) {
      setErro('Valor inválido.')
      return
    }
    setOcupado(true)
    const cat = categorias.find((c) => c.id === categoria)
    const est = normalizarEstabelecimento(estabelecimento) ?? null
    const { error } = await supabase!
      .from('transacoes')
      .update({
        categoria_id: categoria || null,
        valor: saida ? -Math.abs(n) : Math.abs(n),
        descricao: descricao.trim() || null,
        estabelecimento: est,
        conta_id: conta || null,
        data: diaParaIso(dia, t.data),
        ignorada,
        ...(cat && t.tipo !== cat.tipo ? { tipo: cat.tipo } : {}),
        // Marcar como "não ignorado" na mão tira a marca de repetido.
        ...(!ignorada && t.duplicada_de ? { duplicada_de: null } : {}),
      })
      .eq('id', t.id)
    if (error) {
      setErro(error.message)
      setOcupado(false)
      return
    }
    let msg = 'Lançamento salvo.'
    if (categoria && categoria !== (t.categoria_id ?? '') && est && cat) {
      if (confirm(`Aplicar sempre "${cat.nome}" para ${est}?`)) {
        const { data, error: eR } = await supabase!.rpc('aplicar_regra_categoria', {
          p_padrao: est,
          p_categoria: categoria,
          p_categoria_anterior: t.categoria_id,
        })
        if (eR) msg = `Salvo, mas a regra falhou: ${eR.message}`
        else msg = `Regra criada para ${est}${data ? `; ${data} lançamento(s) antigo(s) recategorizado(s)` : ''}.`
      }
    }
    setOcupado(false)
    onFechar(msg)
  }

  async function apagar() {
    // Lançamento do banco voltaria na próxima sincronização: em vez de apagar, sai dos totais.
    if (t.externo_id) {
      if (!confirm('Este lançamento vem do banco e voltaria se fosse apagado. Tirar dos totais (ignorar)?')) return
      setOcupado(true)
      const { error } = await supabase!.from('transacoes').update({ ignorada: true }).eq('id', t.id)
      if (error) {
        setErro(error.message)
        setOcupado(false)
      } else onFechar('Lançamento fora dos totais.')
      return
    }
    if (!confirm(`Apagar "${t.estabelecimento || t.descricao || 'lançamento'}" de ${brlAbs(t.valor)}? Não dá para desfazer.`)) return
    setOcupado(true)
    const { error } = await supabase!.from('transacoes').delete().eq('id', t.id)
    if (error) {
      setErro(error.message)
      setOcupado(false)
    } else onFechar('Lançamento apagado.')
  }

  return (
    <form className="f2-editor f2-form" onSubmit={salvar}>
      <label className="largo">
        Estabelecimento
        <input value={estabelecimento} onChange={(e) => setEstabelecimento(e.target.value)} />
      </label>
      <label>
        Valor (R$)
        <input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} />
      </label>
      <label>
        Tipo
        <select value={saida ? 's' : 'e'} onChange={(e) => setSaida(e.target.value === 's')}>
          <option value="s">Saída</option>
          <option value="e">Entrada</option>
        </select>
      </label>
      <label>
        Categoria
        <SeletorCategoria categorias={categorias} valor={categoria} onChange={setCategoria} />
      </label>
      <label>
        Conta
        <select value={conta} onChange={(e) => setConta(e.target.value)}>
          <option value="">—</option>
          {contas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>
      </label>
      <label>
        Data
        <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={ignorada} onChange={(e) => setIgnorada(e.target.checked)} />
        Ignorar (fora dos totais)
      </label>
      <label className="largo">
        Descrição
        <textarea rows={2} value={descricao} onChange={(e) => setDescricao(e.target.value)} />
      </label>
      {t.parcelas_total && (
        <p className="muted small largo">
          Parcela {t.parcela_atual ?? 1} de {t.parcelas_total}.
        </p>
      )}
      {erro && <p className="error largo">{erro}</p>}
      <div className="botoes largo">
        <button type="submit" disabled={ocupado}>
          Salvar
        </button>
        <button type="button" className="ghost" onClick={() => onFechar()} disabled={ocupado}>
          Cancelar
        </button>
        <button type="button" className="f2-perigo" onClick={apagar} disabled={ocupado}>
          {t.externo_id ? 'Tirar dos totais' : 'Apagar'}
        </button>
      </div>
    </form>
  )
}

const brlAbs = (v: number | string) => brl(Math.abs(Number(v)))

function SeletorCategoria({ categorias, valor, onChange }: { categorias: Categoria[]; valor: string; onChange: (v: string) => void }) {
  const grupos: [string, Categoria['tipo']][] = [
    ['Despesas', 'despesa'],
    ['Receitas', 'receita'],
    ['Transferências', 'transferencia'],
  ]
  return (
    <select value={valor} onChange={(e) => onChange(e.target.value)}>
      <option value="">Sem categoria</option>
      {grupos.map(([rotulo, tipo]) => (
        <optgroup key={tipo} label={rotulo}>
          {categorias
            .filter((c) => c.tipo === tipo)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
        </optgroup>
      ))}
    </select>
  )
}

function NovoLancamento({
  categorias,
  contas,
  regras,
  onPronto,
}: {
  categorias: Categoria[]
  contas: ContaF2[]
  regras: RegraCategoria[]
  onPronto: (msg: string) => void
}) {
  const [valor, setValor] = useState('')
  const [saida, setSaida] = useState(true)
  const [descricao, setDescricao] = useState('')
  const [categoria, setCategoria] = useState('')
  const [conta, setConta] = useState('')
  const [dia, setDia] = useState(diaLocal(new Date()))
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  // Sugere a categoria pelo texto (regras do usuário e palavras-chave), enquanto não escolher.
  const sugerida = useMemo(() => {
    const est = normalizarEstabelecimento(descricao)
    if (!est) return ''
    const r = regraQueBate(est, regras)
    if (r) return r.categoria_id
    const nome = categoriaPorPalavra(est)
    return categorias.find((c) => c.nome === nome)?.id ?? ''
  }, [descricao, regras, categorias])
  const catFinal = categoria || sugerida

  async function salvar(e: FormEvent) {
    e.preventDefault()
    const n = lerValorDigitado(valor)
    if (n === null || n === 0) {
      setErro('Digite o valor, por exemplo 42,90.')
      return
    }
    if (!descricao.trim()) {
      setErro('Diga o que foi (ex.: feira, padaria, aluguel).')
      return
    }
    setOcupado(true)
    const cat = categorias.find((c) => c.id === catFinal)
    const { error } = await supabase!.from('transacoes').insert({
      valor: saida ? -Math.abs(n) : Math.abs(n),
      tipo: cat?.tipo ?? (saida ? 'despesa' : 'receita'),
      descricao: descricao.trim(),
      estabelecimento: normalizarEstabelecimento(descricao),
      categoria_id: catFinal || null,
      conta_id: conta || null,
      data: diaParaIso(dia),
      origem: 'manual',
    })
    setOcupado(false)
    if (error) setErro(error.message)
    else onPronto('Lançamento criado.')
  }

  return (
    <form className="f2-editor f2-form" onSubmit={salvar}>
      <label>
        Valor (R$)
        <input inputMode="decimal" placeholder="0,00" value={valor} onChange={(e) => setValor(e.target.value)} autoFocus />
      </label>
      <label>
        Tipo
        <select value={saida ? 's' : 'e'} onChange={(e) => setSaida(e.target.value === 's')}>
          <option value="s">Saída</option>
          <option value="e">Entrada</option>
        </select>
      </label>
      <label className="largo">
        Descrição
        <input placeholder="Ex.: Feira, Padaria do Zé" value={descricao} onChange={(e) => setDescricao(e.target.value)} />
      </label>
      <label>
        Categoria{!categoria && sugerida ? ' (sugerida)' : ''}
        <SeletorCategoria categorias={categorias} valor={catFinal} onChange={setCategoria} />
      </label>
      <label>
        Conta
        <select value={conta} onChange={(e) => setConta(e.target.value)}>
          <option value="">—</option>
          {contas.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nome}
            </option>
          ))}
        </select>
      </label>
      <label>
        Data
        <input type="date" value={dia} onChange={(e) => setDia(e.target.value)} />
      </label>
      {erro && <p className="error largo">{erro}</p>}
      <div className="botoes largo">
        <button type="submit" disabled={ocupado}>
          Lançar
        </button>
      </div>
    </form>
  )
}
