import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { dataHora } from '../lib/formato'
import { nomeDaInstituicao } from '../fase2/comum'

type Conexao = {
  id: string
  item_id: string
  instituicao: string | null
  erro: string | null
  consentimento_ate: string | null
  atualizada_no_banco: string | null
  ultima_sync: string | null
}
type Resposta = {
  erro?: string
  listou?: boolean | null
  conexoes?: { erro?: string; novas?: number; juntadas?: number }[]
}

const RE_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

/** Dentro de "Ajustes": bancos conectados pelo Open Finance (Meu Pluggy). */
export function Bancos() {
  const [conexoes, setConexoes] = useState<Conexao[]>([])
  const [erro, setErro] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [codigo, setCodigo] = useState('')

  const carregar = useCallback(async () => {
    const { data, error } = await supabase!
      .from('conexoes_banco')
      .select('id, item_id, instituicao, erro, consentimento_ate, atualizada_no_banco, ultima_sync')
      .order('criado_em')
    if (error) setErro(error.message)
    setConexoes((data ?? []) as Conexao[])
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  async function sincronizar() {
    setOcupado(true)
    setErro(null)
    setAviso(null)
    const { data, error } = await supabase!.functions.invoke<Resposta>('sincronizar-bancos', { body: {} })
    if (error) {
      const corpo: Resposta | null = error instanceof FunctionsHttpError ? await error.context.json().catch(() => null) : null
      setErro(corpo?.erro ?? 'Não deu para falar com o servidor. Tente de novo em alguns minutos.')
    } else {
      const lista = data?.conexoes ?? []
      const soma = (c: 'novas' | 'juntadas') => lista.reduce((s, x) => s + (x[c] ?? 0), 0)
      if (lista.length === 0) {
        setAviso(
          data?.listou
            ? 'Nenhum banco liberado ainda. Em passport.pluggy.ai, abra "Acesso via API", copie o itemId de cada banco e cole abaixo.'
            : 'A Pluggy não deixou listar os bancos. Cole abaixo o ID de cada conexão.',
        )
      } else if (lista.some((x) => !x.erro)) {
        setAviso(`Pronto: ${soma('novas')} lançamento(s) novo(s) e ${soma('juntadas')} confirmado(s) pelo banco.`)
      }
    }
    await carregar()
    setOcupado(false)
  }

  async function adicionar(e: FormEvent) {
    e.preventDefault()
    const id = codigo.match(RE_ID)?.[0].toLowerCase()
    if (!id) {
      setErro('O ID tem este formato: 1234abcd-12ab-34cd-56ef-1234567890ab.')
      return
    }
    const { error } = await supabase!.from('conexoes_banco').insert({ item_id: id })
    if (error) {
      setErro(error.code === '23505' ? 'Esse banco já está na lista.' : error.message)
      return
    }
    setCodigo('')
    await sincronizar()
  }

  async function remover(c: Conexao) {
    if (!confirm(`Parar de buscar dados de ${c.instituicao ? nomeDaInstituicao(c.instituicao) : 'este banco'}? Os lançamentos que já vieram continuam.\n\nPara o banco não voltar para a lista, desmarque-o também em passport.pluggy.ai.`)) return
    const { error } = await supabase!.from('conexoes_banco').delete().eq('id', c.id)
    if (error) setErro(error.message)
    await carregar()
  }

  return (
    <section className="card">
      <h2>Bancos conectados</h2>
      <p className="muted small">
        Pelo Open Finance, o FinTrack lê saldo, extrato, cartões e investimentos, inclusive o que não gera notificação. É só leitura e
        os dados chegam cerca de uma vez por dia.
      </p>
      {erro && <p className="error">{erro}</p>}
      {aviso && <p className="notice">{aviso}</p>}

      <ul className="f2-lista">
        {conexoes.map((c) => (
          <li key={c.id}>
            <div className="f2-linha">
              <span className="cresce">
                <strong>{c.instituicao ? nomeDaInstituicao(c.instituicao) : 'Banco novo'}</strong>
                <br />
                <span className="muted small">
                  {c.atualizada_no_banco ? `Dados de ${dataHora(c.atualizada_no_banco)}` : 'Ainda não sincronizado'}
                  {c.consentimento_ate && ` · autorização até ${new Date(c.consentimento_ate).toLocaleDateString('pt-BR')}`}
                </span>
              </span>
              <button className="link inline" onClick={() => remover(c)} disabled={ocupado}>
                remover
              </button>
            </div>
            {c.erro && <p className="error small">{c.erro}</p>}
          </li>
        ))}
      </ul>

      <div className="botoes">
        <button onClick={sincronizar} disabled={ocupado}>
          {ocupado ? 'Buscando… pode levar um minuto' : conexoes.length ? 'Atualizar agora' : 'Buscar meus bancos'}
        </button>
      </div>

      <details>
        <summary className="muted small">Como conectar um banco</summary>
        <ol className="small">
          <li>
            Entre em{' '}
            <a href="https://passport.pluggy.ai" target="_blank" rel="noreferrer">
              passport.pluggy.ai
            </a>{' '}
            e conecte o banco. Espere voltar do app do banco antes de fechar.
          </li>
          <li>Abra "Acesso via API", marque os bancos e copie o itemId de cada um.</li>
          <li>Volte aqui e cole um itemId de cada vez:</li>
        </ol>
        <form className="f2-linha" onSubmit={adicionar}>
          <input
            className="cresce"
            placeholder="ID da conexão"
            aria-label="ID da conexão"
            value={codigo}
            onChange={(e) => {
              setCodigo(e.target.value)
              setErro(null)
            }}
          />
          <button type="submit" disabled={ocupado}>
            Adicionar
          </button>
        </form>
      </details>
    </section>
  )
}
