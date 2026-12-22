import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { Porquinho } from '../visual/Porquinho'
import './fase5.css'

type Mensagem = { papel: 'usuario' | 'assistente' | 'erro'; texto: string }

const MAX_PERGUNTA = 500
const MAX_HISTORICO = 10
const CHAVE_CONVERSA = 'fintrack.perguntar'

const SUGESTOES = [
  'Qual meu maior gasto este mês?',
  'Quanto gastei com delivery no mês passado?',
  'Em quais categorias mais gastei este mês?',
  'Quanto gastei no iFood este ano?',
  'Compare meus gastos deste mês com o mês passado.',
  'Quais foram minhas últimas 10 compras?',
]

function lerConversa(): Mensagem[] {
  try {
    const s = sessionStorage.getItem(CHAVE_CONVERSA)
    return s ? (JSON.parse(s) as Mensagem[]) : []
  } catch {
    return []
  }
}

async function mensagemDeErro(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const corpo = (await error.context.json()) as { erro?: string; codigo?: string }
      if (corpo.codigo === 'sem_chave')
        return 'Falta configurar a chave da API do Claude. Cadastre o secret ANTHROPIC_API_KEY na função "perguntar" do Supabase.'
      if (corpo.erro) return corpo.erro
    } catch {
      /* corpo não é JSON */
    }
    return `O servidor respondeu com erro (${error.context.status}).`
  }
  return 'Não foi possível falar com o servidor. Verifique a internet e tente de novo.'
}

export function Perguntar() {
  const [conversa, setConversa] = useState<Mensagem[]>(lerConversa)
  const [texto, setTexto] = useState('')
  const [carregando, setCarregando] = useState(false)
  const fim = useRef<HTMLDivElement>(null)

  useEffect(() => {
    try {
      sessionStorage.setItem(CHAVE_CONVERSA, JSON.stringify(conversa.slice(-40)))
    } catch {
      /* ignora */
    }
    fim.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [conversa, carregando])

  async function perguntar(pergunta: string) {
    pergunta = pergunta.trim()
    if (!pergunta || carregando) return
    if (pergunta.length > MAX_PERGUNTA) pergunta = pergunta.slice(0, MAX_PERGUNTA)
    const historico = conversa
      .filter((m) => m.papel !== 'erro')
      .slice(-MAX_HISTORICO)
      .map((m) => ({ papel: m.papel, texto: m.texto.slice(0, 2000) }))
    setConversa((c) => [...c, { papel: 'usuario', texto: pergunta }])
    setTexto('')
    setCarregando(true)
    const { data, error } = await supabase!.functions.invoke<{ resposta: string }>('perguntar', {
      body: { pergunta, historico },
    })
    if (error || !data) {
      const msg = await mensagemDeErro(error)
      setConversa((c) => [...c, { papel: 'erro', texto: msg }])
    } else {
      setConversa((c) => [...c, { papel: 'assistente', texto: data.resposta }])
    }
    setCarregando(false)
  }

  function enviar(e: FormEvent) {
    e.preventDefault()
    perguntar(texto)
  }

  return (
    <section className="card">
      <div className="row">
        <h2>Perguntar</h2>
        {conversa.length > 0 && (
          <button className="ghost" onClick={() => setConversa([])} disabled={carregando}>
            Nova conversa
          </button>
        )}
      </div>
      {conversa.length === 0 && <Porquinho tamanho={120} enfeite />}
      <p className="muted small" style={{ margin: 0 }}>
        Pergunte sobre seus gastos em português. A IA consulta seus lançamentos (só leitura) e responde.
      </p>

      {conversa.length === 0 && (
        <div className="f5-sugestoes" aria-label="Sugestões de perguntas">
          {SUGESTOES.map((s) => (
            <button key={s} onClick={() => perguntar(s)} disabled={carregando}>
              {s}
            </button>
          ))}
        </div>
      )}

      <div className="f5-chat" aria-live="polite">
        {conversa.map((m, i) => (
          <div key={i} className={`f5-msg ${m.papel === 'usuario' ? 'voce' : m.papel === 'erro' ? 'erro' : 'ia'}`}>
            {m.texto}
          </div>
        ))}
        {carregando && (
          <div className="f5-msg ia carregando">
            Consultando seus lançamentos<span className="f5-pontos" />
          </div>
        )}
        <div ref={fim} />
      </div>

      <form className="f5-form" onSubmit={enviar}>
        <textarea
          rows={2}
          maxLength={MAX_PERGUNTA}
          placeholder="Ex.: Quanto gastei com delivery em novembro?"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              perguntar(texto)
            }
          }}
        />
        <button type="submit" disabled={carregando || !texto.trim()}>
          {carregando ? '…' : 'Enviar'}
        </button>
      </form>
      {texto.length > MAX_PERGUNTA - 50 && (
        <p className="muted small">
          {texto.length}/{MAX_PERGUNTA} caracteres
        </p>
      )}
    </section>
  )
}
