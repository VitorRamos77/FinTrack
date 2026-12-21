import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { dataHora } from '../lib/formato'
import { nomeDoApp } from '../lib/native'
import type { Categoria, RegraCategoria } from '../lib/tipos'
import { nomeDaInstituicao, ordenarCategorias, TIPOS_CATEGORIA, TIPOS_CONTA, type ContaF2 } from './comum'
import './fase2.css'

type NotifErro = {
  id: number
  pacote: string
  titulo: string | null
  texto: string | null
  texto_grande: string | null
  postada_em: string
  motivo: string | null
}

type Resumo = { lidas: number; lancamentos: number; ignoradas: number; erros: number; repetidas: number }

/** Dentro de "Ajustes": cartões monitorados, categorias, regras e notificações não reconhecidas. */
export function AjustesCategorizacao() {
  const [contas, setContas] = useState<ContaF2[]>([])
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [regras, setRegras] = useState<RegraCategoria[]>([])
  const [erros, setErros] = useState<NotifErro[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const [k, c, r, n] = await Promise.all([
      supabase!.from('contas').select('*').order('criado_em'),
      supabase!.from('categorias').select('id, nome, tipo, cor, icone'),
      supabase!.from('regras_categoria').select('id, padrao, categoria_id').order('padrao'),
      supabase!
        .from('notificacoes_brutas')
        .select('id, pacote, titulo, texto, texto_grande, postada_em, motivo')
        .eq('status', 'erro')
        .order('postada_em', { ascending: false })
        .limit(50),
    ])
    const e = k.error ?? c.error ?? r.error ?? n.error
    if (e) setErro(e.message)
    else setErro(null)
    setContas((k.data ?? []) as ContaF2[])
    setCategorias(ordenarCategorias((c.data ?? []) as Categoria[]))
    setRegras((r.data ?? []) as RegraCategoria[])
    setErros((n.data ?? []) as NotifErro[])
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const ctx = { carregar, setErro, setAviso }

  return (
    <section className="card">
      <h2>Lançamentos automáticos</h2>
      {erro && <p className="error">{erro}</p>}
      {aviso && <p className="notice">{aviso}</p>}
      <Contas contas={contas} {...ctx} />
      <Categorias categorias={categorias} {...ctx} />
      <Regras regras={regras} categorias={categorias} {...ctx} />
      <NaoReconhecidas itens={erros} {...ctx} />
    </section>
  )
}

type Ctx = { carregar: () => Promise<void>; setErro: (s: string | null) => void; setAviso: (s: string | null) => void }

// ---------------------------------------------------------------- cartões e contas

function Contas({ contas, carregar, setErro, setAviso }: { contas: ContaF2[] } & Ctx) {
  const [editando, setEditando] = useState<string | null>(null)
  const [criando, setCriando] = useState(false)
  const novas = contas.filter((c) => c.decidida === false)

  async function monitorar(c: ContaF2, sim: boolean) {
    const { data, error } = await supabase!.rpc('definir_monitoramento', { p_conta: c.id, p_monitorar: sim })
    if (error) setErro(error.message)
    else {
      setErro(null)
      setAviso(
        sim
          ? `${c.nome}: monitorado${data ? `, ${data} lançamento(s) voltaram a contar` : ''}.`
          : `${c.nome}: não monitorado${data ? `, ${data} lançamento(s) agora ignorados` : ''}.`,
      )
    }
    carregar()
  }

  return (
    <>
      <h3 className="f2-sub">Cartões e contas</h3>
      <p className="muted small">
        Só os cartões ligados entram nos totais. Notificações de cartões desligados ficam guardadas como ignoradas.
      </p>
      {novas.map((c) => (
        <div key={c.id} className="f2-destaque">
          <p style={{ margin: 0 }}>
            Cartão novo detectado {c.instituicao === 'samsung_wallet' ? 'na Samsung Wallet' : `no ${nomeDaInstituicao(c.instituicao)}`}:{' '}
            <strong>{c.nome}</strong>. Monitorar?
          </p>
          <div className="botoes">
            <button onClick={() => monitorar(c, true)}>Sim, monitorar</button>
            <button className="ghost" onClick={() => monitorar(c, false)}>
              Não
            </button>
          </div>
        </div>
      ))}
      <ul className="f2-lista">
        {contas.map((c) =>
          editando === c.id ? (
            <li key={c.id}>
              <FormConta
                conta={c}
                onFechar={(ok) => {
                  setEditando(null)
                  if (ok) setAviso('Conta salva.')
                  carregar()
                }}
                setErro={setErro}
              />
            </li>
          ) : (
            <li key={c.id}>
              <div className="f2-linha">
                <span className="cresce">
                  <strong>{c.nome}</strong>
                  <br />
                  <span className="muted small">
                    {nomeDaInstituicao(c.instituicao)} · {TIPOS_CONTA.find((t) => t.id === c.tipo)?.nome}
                    {c.final_cartao ? ` · final ${c.final_cartao}` : ''}
                    {c.dia_fechamento ? ` · fecha dia ${c.dia_fechamento}` : ''}
                    {c.dia_vencimento ? ` · vence dia ${c.dia_vencimento}` : ''}
                  </span>
                </span>
                <label className="f2-chave">
                  <input type="checkbox" checked={c.monitorada} onChange={(e) => monitorar(c, e.target.checked)} />
                  monitorar
                </label>
                <button className="ghost" onClick={() => setEditando(c.id)}>
                  Editar
                </button>
              </div>
            </li>
          ),
        )}
      </ul>
      {contas.length === 0 && <p className="muted">Nenhuma conta ainda. Elas aparecem sozinhas com a primeira notificação do banco.</p>}
      {criando ? (
        <FormConta
          onFechar={(ok) => {
            setCriando(false)
            if (ok) setAviso('Conta criada.')
            carregar()
          }}
          setErro={setErro}
        />
      ) : (
        <div className="botoes">
          <button className="ghost" onClick={() => setCriando(true)}>
            + Nova conta
          </button>
        </div>
      )}
    </>
  )
}

function FormConta({ conta, onFechar, setErro }: { conta?: ContaF2; onFechar: (ok: boolean) => void; setErro: Ctx['setErro'] }) {
  const [nome, setNome] = useState(conta?.nome ?? '')
  const [tipo, setTipo] = useState<ContaF2['tipo']>(conta?.tipo ?? 'cartao')
  const [final, setFinal] = useState(conta?.final_cartao ?? '')
  const [fecha, setFecha] = useState(conta?.dia_fechamento?.toString() ?? '')
  const [vence, setVence] = useState(conta?.dia_vencimento?.toString() ?? '')
  const [instituicao, setInstituicao] = useState(conta?.instituicao ?? '')

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (!nome.trim()) return setErro('Dê um nome para a conta.')
    if (final && !/^\d{4}$/.test(final)) return setErro('O final do cartão tem 4 números.')
    const dia = (s: string) => {
      const n = Number(s)
      return s && n >= 1 && n <= 31 ? Math.trunc(n) : null
    }
    const dados = {
      nome: nome.trim(),
      tipo,
      final_cartao: final || null,
      dia_fechamento: dia(fecha),
      dia_vencimento: dia(vence),
      instituicao: instituicao || null,
      decidida: true,
    }
    const { error } = conta
      ? await supabase!.from('contas').update(dados).eq('id', conta.id)
      : await supabase!.from('contas').insert({ ...dados, monitorada: true })
    if (error) return setErro(error.message)
    setErro(null)
    onFechar(true)
  }

  async function apagar() {
    if (!conta) return
    if (!confirm(`Apagar a conta "${conta.nome}"? Os lançamentos dela continuam, mas ficam sem conta.`)) return
    const { error } = await supabase!.from('contas').delete().eq('id', conta.id)
    if (error) return setErro(error.message)
    onFechar(true)
  }

  return (
    <form className="f2-editor f2-form" onSubmit={salvar}>
      <label className="largo">
        Nome
        <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Cartão Inter" />
      </label>
      <label>
        Tipo
        <select value={tipo} onChange={(e) => setTipo(e.target.value as ContaF2['tipo'])}>
          {TIPOS_CONTA.map((t) => (
            <option key={t.id} value={t.id}>
              {t.nome}
            </option>
          ))}
        </select>
      </label>
      <label>
        Banco / origem
        <select value={instituicao} onChange={(e) => setInstituicao(e.target.value)}>
          <option value="">Manual</option>
          <option value="inter">Inter</option>
          <option value="bb">Banco do Brasil</option>
          <option value="samsung_wallet">Samsung Wallet</option>
        </select>
      </label>
      <label>
        Final do cartão
        <input inputMode="numeric" maxLength={4} value={final} onChange={(e) => setFinal(e.target.value.replace(/\D/g, ''))} />
      </label>
      <span />
      <label>
        Dia de fechamento
        <input inputMode="numeric" value={fecha} onChange={(e) => setFecha(e.target.value.replace(/\D/g, ''))} />
      </label>
      <label>
        Dia de vencimento
        <input inputMode="numeric" value={vence} onChange={(e) => setVence(e.target.value.replace(/\D/g, ''))} />
      </label>
      <div className="botoes largo">
        <button type="submit">Salvar</button>
        <button type="button" className="ghost" onClick={() => onFechar(false)}>
          Cancelar
        </button>
        {conta && (
          <button type="button" className="f2-perigo" onClick={apagar}>
            Apagar
          </button>
        )}
      </div>
    </form>
  )
}

// ---------------------------------------------------------------- categorias

function Categorias({ categorias, carregar, setErro, setAviso }: { categorias: Categoria[] } & Ctx) {
  const [nome, setNome] = useState('')
  const [tipo, setTipo] = useState<Categoria['tipo']>('despesa')
  const [cor, setCor] = useState('#6b7280')
  const [aberto, setAberto] = useState(false)

  async function criar(e: FormEvent) {
    e.preventDefault()
    if (!nome.trim()) return
    const { error } = await supabase!.from('categorias').insert({ nome: nome.trim(), tipo, cor })
    if (error) setErro(error.code === '23505' ? 'Já existe uma categoria com esse nome.' : error.message)
    else {
      setErro(null)
      setNome('')
      setAviso('Categoria criada.')
    }
    carregar()
  }

  async function mudar(c: Categoria, dados: Partial<Categoria>) {
    const { error } = await supabase!.from('categorias').update(dados).eq('id', c.id)
    if (error) setErro(error.code === '23505' ? 'Já existe uma categoria com esse nome.' : error.message)
    else setErro(null)
    carregar()
  }

  async function apagar(c: Categoria) {
    if (!confirm(`Apagar a categoria "${c.nome}"? Os lançamentos dela ficam sem categoria e as regras dela somem.`)) return
    const { error } = await supabase!.from('categorias').delete().eq('id', c.id)
    if (error) setErro(error.message)
    else setAviso(`Categoria "${c.nome}" apagada.`)
    carregar()
  }

  return (
    <>
      <h3 className="f2-sub row">
        Categorias
        <button className="ghost" onClick={() => setAberto(!aberto)}>
          {aberto ? 'Fechar' : `Ver (${categorias.length})`}
        </button>
      </h3>
      {aberto && (
        <>
          <ul className="f2-lista">
            {categorias.map((c) => (
              <li key={c.id}>
                <div className="f2-linha">
                  <input type="color" value={c.cor} onChange={(e) => mudar(c, { cor: e.target.value })} aria-label={`Cor de ${c.nome}`} />
                  <input
                    className="cresce"
                    defaultValue={c.nome}
                    aria-label="Nome"
                    onBlur={(e) => {
                      const v = e.target.value.trim()
                      if (v && v !== c.nome) mudar(c, { nome: v })
                    }}
                  />
                  <select value={c.tipo} onChange={(e) => mudar(c, { tipo: e.target.value as Categoria['tipo'] })} aria-label="Tipo">
                    {TIPOS_CATEGORIA.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.nome}
                      </option>
                    ))}
                  </select>
                  <button className="link inline" onClick={() => apagar(c)}>
                    apagar
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <form className="f2-linha" onSubmit={criar} style={{ marginTop: 8 }}>
            <input type="color" value={cor} onChange={(e) => setCor(e.target.value)} aria-label="Cor" />
            <input className="cresce" placeholder="Nova categoria" value={nome} onChange={(e) => setNome(e.target.value)} />
            <select value={tipo} onChange={(e) => setTipo(e.target.value as Categoria['tipo'])} aria-label="Tipo">
              {TIPOS_CATEGORIA.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.nome}
                </option>
              ))}
            </select>
            <button type="submit">Criar</button>
          </form>
        </>
      )}
    </>
  )
}

// ---------------------------------------------------------------- regras

function Regras({ regras, categorias, carregar, setErro }: { regras: RegraCategoria[]; categorias: Categoria[] } & Ctx) {
  async function apagar(r: RegraCategoria) {
    if (!confirm(`Apagar a regra "${r.padrao}"? Os lançamentos já categorizados não mudam.`)) return
    const { error } = await supabase!.from('regras_categoria').delete().eq('id', r.id)
    if (error) setErro(error.message)
    carregar()
  }
  return (
    <>
      <h3 className="f2-sub">Regras</h3>
      <p className="muted small">
        Nascem quando você troca a categoria de um lançamento e escolhe "aplicar sempre". Valem antes das palavras-chave padrão.
      </p>
      {regras.length === 0 && <p className="muted">Nenhuma regra ainda.</p>}
      <ul className="f2-lista">
        {regras.map((r) => {
          const c = categorias.find((x) => x.id === r.categoria_id)
          return (
            <li key={r.id}>
              <div className="f2-linha">
                <span className="cresce">
                  contém <strong>{r.padrao}</strong> →{' '}
                  <span className="f2-cat">
                    <span className="f2-bolinha" style={{ background: c?.cor }} />
                    {c?.nome ?? '?'}
                  </span>
                </span>
                <button className="link inline" onClick={() => apagar(r)}>
                  apagar
                </button>
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

// ---------------------------------------------------------------- notificações não reconhecidas

function NaoReconhecidas({ itens, carregar, setErro, setAviso }: { itens: NotifErro[] } & Ctx) {
  const [ocupado, setOcupado] = useState(false)

  async function reprocessar(corpo: { ids?: number[]; todas?: boolean }) {
    setOcupado(true)
    const { data, error } = await supabase!.functions.invoke<Resumo>('reprocessar-notificacoes', { body: corpo })
    setOcupado(false)
    if (error || !data) setErro(error?.message ?? 'Falha ao reprocessar.')
    else {
      setErro(null)
      setAviso(
        `Reprocessadas ${data.lidas}: ${data.lancamentos} lançamento(s), ${data.ignoradas} ignorada(s), ${data.erros} ainda sem leitura` +
          (data.repetidas ? `, ${data.repetidas} repetida(s)` : '') +
          '.',
      )
    }
    carregar()
  }

  async function ignorar(n: NotifErro) {
    const { error } = await supabase!
      .from('notificacoes_brutas')
      .update({ status: 'ignorada', motivo: 'ignorada por você' })
      .eq('id', n.id)
    if (error) setErro(error.message)
    carregar()
  }

  return (
    <>
      <h3 className="f2-sub">Notificações não reconhecidas</h3>
      <p className="muted small">Pareciam movimentação, mas o leitor não entendeu. Quando o leitor melhorar, reprocesse.</p>
      {itens.length === 0 && <p className="muted">Nenhuma. Tudo que chegou foi entendido.</p>}
      <ul className="f2-lista">
        {itens.map((n) => (
          <li key={n.id}>
            <div className="row">
              <strong>{nomeDoApp(n.pacote)}</strong>
              <span className="muted small">{dataHora(n.postada_em)}</span>
            </div>
            <pre className="f2-cru">{[n.titulo, n.texto_grande ?? n.texto].filter(Boolean).join('\n')}</pre>
            {n.motivo && <span className="muted small">{n.motivo}</span>}
            <div className="botoes">
              <button className="ghost" disabled={ocupado} onClick={() => reprocessar({ ids: [n.id] })}>
                Reprocessar
              </button>
              <button className="ghost" disabled={ocupado} onClick={() => ignorar(n)}>
                Ignorar
              </button>
            </div>
          </li>
        ))}
      </ul>
      <div className="botoes">
        {itens.length > 1 && (
          <button className="ghost" disabled={ocupado} onClick={() => reprocessar({})}>
            Reprocessar as não reconhecidas
          </button>
        )}
        <button
          className="ghost"
          disabled={ocupado}
          onClick={() => {
            if (confirm('Ler de novo TODAS as notificações guardadas? Lançamentos existentes são atualizados sem perder a categoria que você escolheu.'))
              reprocessar({ todas: true })
          }}
        >
          Reprocessar todas
        </button>
      </div>
    </>
  )
}
