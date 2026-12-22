import { useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './lib/supabase'
import { isNative } from './lib/native'
import { Captura } from './components/Captura'
import { Notificacoes } from './components/Notificacoes'
import { Lancamentos } from './fase2/Lancamentos'
import { AjustesCategorizacao } from './fase2/AjustesCategorizacao'
import { Controle } from './fase3/Controle'
import { Inicio } from './fase4/Inicio'
import { Patrimonio } from './fase4/Patrimonio'
import { Perguntar } from './fase5/Perguntar'
import { AjustesExtras } from './fase5/AjustesExtras'
import { Bloqueio } from './fase5/Bloqueio'
import { Bancos } from './bancos/Bancos'
import { Porquinho } from './visual/Porquinho'
import { Icone } from './visual/Icone'

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!supabase) {
      setLoading(false)
      return
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setLoading(false)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (!supabase) return <NotConfigured />
  if (loading) return <main className="center muted">Carregando…</main>
  return session ? <Home session={session} /> : <Login />
}

function NotConfigured() {
  return (
    <main className="card">
      <h1>FinTrack</h1>
      <p>Falta configurar o Supabase.</p>
      <p className="muted">
        Copie <code>.env.example</code> para <code>.env.local</code> e preencha <code>VITE_SUPABASE_URL</code> e{' '}
        <code>VITE_SUPABASE_ANON_KEY</code>.
      </p>
    </main>
  )
}

function translateAuthError(message: string): string {
  if (message === 'Invalid login credentials') return 'E-mail ou senha incorretos.'
  if (message === 'Email not confirmed') return 'Confirme o e-mail pelo link que enviamos antes de entrar.'
  if (message.includes('Database error saving new user')) return 'Cadastro fechado: o FinTrack já tem dono.'
  if (message.includes('Password should be at least')) return 'A senha precisa ter pelo menos 6 caracteres.'
  return message
}

function Login() {
  const [mode, setMode] = useState<'entrar' | 'criar'>('entrar')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!email || !password) {
      setError('Preencha e-mail e senha.')
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    if (mode === 'entrar') {
      const { error } = await supabase!.auth.signInWithPassword({ email, password })
      if (error) setError(translateAuthError(error.message))
    } else {
      const { data, error } = await supabase!.auth.signUp({ email, password })
      if (error) setError(translateAuthError(error.message))
      else if (!data.session) {
        setNotice('Conta criada. Abra o link que chegou no seu e-mail para confirmar e depois entre aqui.')
        setMode('entrar')
      }
    }
    setBusy(false)
  }

  return (
    <main className="card entrada">
      <Porquinho humor="feliz" tamanho={150} enfeite />
      <h1>FinTrack</h1>
      <p className="muted">
        {mode === 'entrar'
          ? 'Você só entra uma vez neste aparelho: depois o FinTrack abre direto.'
          : 'Primeiro acesso: crie a sua conta. Depois disso, ninguém mais consegue criar outra.'}
      </p>
      <form onSubmit={submit} className="stack" noValidate>
        <label>
          E-mail
          <input
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
              setError(null)
            }}
          />
        </label>
        <label>
          Senha
          <input
            type="password"
            autoComplete={mode === 'entrar' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              setError(null)
            }}
          />
        </label>
        {error && <p className="error">{error}</p>}
        {notice && <p className="notice">{notice}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Aguarde…' : mode === 'entrar' ? 'Entrar' : 'Criar conta'}
        </button>
      </form>
      <button
        type="button"
        className="link"
        onClick={() => {
          setMode(mode === 'entrar' ? 'criar' : 'entrar')
          setError(null)
        }}
      >
        {mode === 'entrar' ? 'Primeiro acesso? Criar conta' : 'Já tenho conta'}
      </button>
    </main>
  )
}

type Aba = 'inicio' | 'lancamentos' | 'controle' | 'patrimonio' | 'perguntar' | 'ajustes'

const ABAS: { id: Aba; nome: string; icone: string }[] = [
  { id: 'inicio', nome: 'Início', icone: 'home' },
  { id: 'lancamentos', nome: 'Lançamentos', icone: 'lista' },
  { id: 'controle', nome: 'Controle', icone: 'alvo' },
  { id: 'patrimonio', nome: 'Patrimônio', icone: 'cofre' },
  { id: 'perguntar', nome: 'Perguntar', icone: 'fala' },
  { id: 'ajustes', nome: 'Ajustes', icone: 'ajustes' },
]

function abaInicial(): Aba {
  const h = location.hash.slice(1) as Aba
  return ABAS.some((a) => a.id === h) ? h : 'inicio'
}

function Home({ session }: { session: Session }) {
  const [aba, setAba] = useState<Aba>(abaInicial)

  useEffect(() => {
    // Categorias iniciais no primeiro uso (não duplica).
    supabase!.rpc('garantir_categorias_padrao')
  }, [])

  useEffect(() => {
    const onHash = () => setAba(abaInicial())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  function ir(a: Aba) {
    location.hash = a
    setAba(a)
    window.scrollTo(0, 0)
  }

  return (
    <Bloqueio>
      <div className={`pagina aba-${aba}`}>
        <header className="row topo">
          <h1 className="marca">
            <Porquinho tamanho={40} enfeite />
            FinTrack
          </h1>
          <button className="redondo" aria-label="Ajustes" aria-current={aba === 'ajustes' ? 'page' : undefined} onClick={() => ir('ajustes')}>
            <Icone nome="ajustes" />
          </button>
        </header>

        {aba === 'inicio' && <Inicio />}
        {aba === 'lancamentos' && <Lancamentos />}
        {aba === 'controle' && <Controle />}
        {aba === 'patrimonio' && <Patrimonio />}
        {aba === 'perguntar' && <Perguntar />}
        {aba === 'ajustes' && (
          <>
            <Bancos />
            <Captura />
            <AjustesCategorizacao />
            <AjustesExtras />
            <Notificacoes />
            <section className="card row">
              <span className="muted">Conta aberta neste aparelho</span>
              <button
                className="ghost"
                onClick={() => {
                  if (confirm('Sair deste aparelho? Você vai precisar entrar de novo.')) supabase!.auth.signOut()
                }}
              >
                Sair
              </button>
            </section>
          </>
        )}

        <p className="muted small rodape">
          {session.user.email} · {isNative ? 'app Android' : 'navegador'} · versão do site {__BUILD_TIME__}
        </p>
      </div>
      <nav className="abas" aria-label="Seções">
        <span className="marca">
          <Porquinho tamanho={44} enfeite />
          FinTrack
        </span>
        {ABAS.map((a) => (
          <button key={a.id} className={`${a.id === aba ? 'ativa' : ''} item-${a.id}`} aria-current={a.id === aba ? 'page' : undefined} onClick={() => ir(a.id)}>
            <Icone nome={a.icone} />
            <span>{a.nome}</span>
          </button>
        ))}
      </nav>
    </Bloqueio>
  )
}
