import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import type { Categoria, Conta } from '../lib/tipos'
import { normalizar, type Resumo } from './util'
import { PrevisaoCard } from './PrevisaoCard'
import { Orcamentos } from './Orcamentos'
import { ContasFixas } from './ContasFixas'
import { Compromissos } from '../fase6/Compromissos'
import './fase3.css'

/** Aba Controle: previsão do fim do mês, orçamento por categoria, contas fixas, assinaturas e parcelas. */
export function Controle() {
  const [resumo, setResumo] = useState<Resumo | null>(null)
  const [categorias, setCategorias] = useState<Categoria[]>([])
  const [contas, setContas] = useState<Conta[]>([])
  const [erro, setErro] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    const [r, cats, cts] = await Promise.all([
      supabase!.rpc('fase3_resumo_controle'),
      supabase!.from('categorias').select('id, nome, tipo, cor, icone').order('nome'),
      supabase!.from('contas').select('*').order('nome'),
    ])
    const falha = r.error ?? cats.error ?? cts.error
    if (falha) {
      setErro('Não consegui carregar o controle: ' + falha.message)
      return
    }
    setErro(null)
    setResumo(normalizar(r.data as Resumo))
    setCategorias((cats.data ?? []) as Categoria[])
    setContas((cts.data ?? []) as Conta[])
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  if (erro)
    return (
      <section className="card stack">
        <p className="error">{erro}</p>
        <div className="botoes">
          <button className="ghost" onClick={carregar}>
            Tentar de novo
          </button>
        </div>
      </section>
    )
  if (!resumo) return <section className="card muted">Carregando…</section>

  return (
    <>
      <PrevisaoCard resumo={resumo} />
      <Orcamentos resumo={resumo} aoMudar={carregar} />
      <ContasFixas resumo={resumo} categorias={categorias} contas={contas} aoMudar={carregar} />
      <Compromissos />
    </>
  )
}
