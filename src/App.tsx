import { useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { Capacitor } from '@capacitor/core'
import { supabase } from './lib/supabase'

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

function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!email || !password) {
      setError('Preencha e-mail e senha.')
      return
    }
    setBusy(true)
    setError(null)
    const { error } = await supabase!.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (error) setError(error.message === 'Invalid login credentials' ? 'E-mail ou senha incorretos.' : error.message)
  }

  return (
    <main className="card">
      <h1>FinTrack</h1>
      <p className="muted">Entre para ver suas finanças.</p>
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
            autoComplete="current-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              setError(null)
            }}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button type="submit" disabled={busy}>
          {busy ? 'Entrando…' : 'Entrar'}
        </button>
      </form>
    </main>
  )
}

function Home({ session }: { session: Session }) {
  const native = Capacitor.isNativePlatform()
  return (
    <main className="card">
      <header className="row">
        <h1>FinTrack</h1>
        <button className="ghost" onClick={() => supabase!.auth.signOut()}>
          Sair
        </button>
      </header>
      <p>Olá, {session.user.email}.</p>
      <ul className="info">
        <li>
          <span className="muted">Rodando em:</span> {native ? 'app Android' : 'navegador'}
        </li>
        <li>
          <span className="muted">Versão do site:</span> {__BUILD_TIME__}
        </li>
      </ul>
      <p className="muted">Fase 0 pronta. Próximo passo: capturar as notificações do Inter e do BB.</p>
    </main>
  )
}
