import { useState, type FormEvent } from 'react'
import { supabase } from '../lib/supabase'
import { brl, nomeDoMes } from '../lib/formato'
import { dataLocal, diaMes, lerValor, paraCampo, type CategoriaResumo, type Resumo } from './util'

/** Sugestão de limite: média dos últimos 3 meses, arredondada para cima de 10 em 10. */
const sugestao = (c: CategoriaResumo) => (c.media_3m > 0 ? Math.ceil(c.media_3m / 10) * 10 : 0)

function corDaBarra(pct: number) {
  if (pct > 100) return 'f3-vermelho'
  if (pct >= 80) return 'f3-amarelo'
  return 'f3-verde'
}

export function Orcamentos({ resumo, aoMudar }: { resumo: Resumo; aoMudar: () => Promise<void> }) {
  const comLimite = resumo.categorias.filter((c) => c.limite != null)
  const semLimite = resumo.categorias.filter((c) => c.limite == null)
  const diasComHoje = resumo.dias_restantes + 1
  const [editando, setEditando] = useState<string | null>(null) // categoria_id, ou 'nova'
  const [erro, setErro] = useState<string | null>(null)

  async function salvar(categoriaId: string, valor: number) {
    setErro(null)
    const { error } = await supabase!
      .from('orcamentos')
      .upsert({ categoria_id: categoriaId, limite: valor }, { onConflict: 'user_id,categoria_id' })
    if (error) {
      setErro('Não consegui salvar o limite: ' + error.message)
      return
    }
    setEditando(null)
    await aoMudar()
  }

  async function remover(c: CategoriaResumo) {
    if (!c.orcamento_id || !confirm(`Remover o limite de ${c.nome}?`)) return
    const { error } = await supabase!.from('orcamentos').delete().eq('id', c.orcamento_id)
    if (error) setErro('Não consegui remover: ' + error.message)
    else await aoMudar()
  }

  return (
    <section className="card stack">
      <div className="row">
        <h2 className="f3-sem-margem">Orçamento de {nomeDoMes(dataLocal(resumo.hoje)).split(' ')[0]}</h2>
        {editando !== 'nova' && semLimite.length > 0 && (
          <button className="ghost" onClick={() => setEditando('nova')}>
            Definir limite
          </button>
        )}
      </div>
      {erro && <p className="error">{erro}</p>}

      {editando === 'nova' && (
        <FormLimite categorias={semLimite} aoSalvar={salvar} aoCancelar={() => setEditando(null)} />
      )}

      {comLimite.length === 0 && editando !== 'nova' && (
        <p className="muted">
          Nenhum limite definido. Defina um limite mensal por categoria e o FinTrack avisa no celular quando você
          chegar a 80% e a 100%.
        </p>
      )}

      <ul className="lista f3-orcamentos">
        {comLimite.map((c) => {
          const limite = c.limite!
          const pct = limite > 0 ? (c.gasto / limite) * 100 : 0
          const resta = limite - c.gasto
          return (
            <li key={c.categoria_id}>
              {editando === c.categoria_id ? (
                <FormLimite
                  categorias={[c]}
                  inicial={limite}
                  aoSalvar={salvar}
                  aoCancelar={() => setEditando(null)}
                />
              ) : (
                <>
                  <div className="row">
                    <strong>
                      <span className="f3-bolinha" style={{ background: c.cor }} />
                      {c.nome}
                    </strong>
                    <span className="small">
                      {brl(c.gasto)} de {brl(limite)}
                    </span>
                  </div>
                  <div
                    className="f3-barra"
                    role="progressbar"
                    aria-valuenow={Math.round(pct)}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={`${c.nome}: ${Math.round(pct)}% do limite`}
                  >
                    <div className={corDaBarra(pct)} style={{ width: `${Math.min(pct, 100)}%` }} />
                  </div>
                  <div className="row small">
                    <span className={pct > 100 ? 'error' : 'muted'}>
                      {resta >= 0
                        ? `${Math.round(pct)}% · pode gastar ${brl(resta / diasComHoje)}/dia até ${diaMes(resumo.fim_mes)}`
                        : `${Math.round(pct)}% · passou ${brl(-resta)} do limite`}
                    </span>
                    <span>
                      <button className="link inline" onClick={() => setEditando(c.categoria_id)}>
                        Alterar
                      </button>
                      <button className="link inline" onClick={() => remover(c)}>
                        Remover
                      </button>
                    </span>
                  </div>
                </>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function FormLimite({
  categorias,
  inicial,
  aoSalvar,
  aoCancelar,
}: {
  categorias: CategoriaResumo[]
  inicial?: number
  aoSalvar: (categoriaId: string, valor: number) => Promise<void>
  aoCancelar: () => void
}) {
  const [categoriaId, setCategoriaId] = useState(categorias[0]?.categoria_id ?? '')
  const [valor, setValor] = useState(inicial != null ? paraCampo(inicial) : '')
  const [erro, setErro] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const cat = categorias.find((c) => c.categoria_id === categoriaId)
  const sug = cat ? sugestao(cat) : 0

  async function enviar(e: FormEvent) {
    e.preventDefault()
    const v = lerValor(valor)
    if (!categoriaId) return setErro('Escolha a categoria.')
    if (!(v > 0)) return setErro('Informe um limite maior que zero.')
    setOcupado(true)
    await aoSalvar(categoriaId, Math.round(v * 100) / 100)
    setOcupado(false)
  }

  return (
    <form className="stack f3-form" onSubmit={enviar} noValidate>
      {categorias.length > 1 || inicial == null ? (
        <label>
          Categoria
          <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
            {categorias.map((c) => (
              <option key={c.categoria_id} value={c.categoria_id}>
                {c.nome}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <strong>{cat?.nome}</strong>
      )}
      <label>
        Limite por mês (R$)
        <input
          inputMode="decimal"
          value={valor}
          placeholder="500"
          onChange={(e) => {
            setValor(e.target.value)
            setErro(null)
          }}
        />
      </label>
      {cat && (
        <p className="muted small f3-sem-margem">
          {sug > 0 ? (
            <>
              Média dos últimos 3 meses: {brl(cat.media_3m)}.{' '}
              <button type="button" className="link inline" onClick={() => setValor(String(sug))}>
                Usar {brl(sug)}
              </button>
            </>
          ) : (
            'Sem gastos nesta categoria nos últimos 3 meses para sugerir um valor.'
          )}
        </p>
      )}
      {erro && <p className="error">{erro}</p>}
      <div className="botoes">
        <button type="submit" disabled={ocupado}>
          {ocupado ? 'Salvando…' : 'Salvar'}
        </button>
        <button type="button" className="ghost" onClick={aoCancelar}>
          Cancelar
        </button>
      </div>
    </form>
  )
}
