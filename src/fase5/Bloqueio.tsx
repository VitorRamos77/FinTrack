import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Porquinho } from '../visual/Porquinho'
import { FinTrack, isNative, temPluginNativo } from '../lib/native'
import { bloqueioLigado, EVENTO_BLOQUEIO } from './preferenciasLocais'
import './fase5.css'

const TEMPO_FORA_MS = 5 * 60 * 1000

type Estado = 'livre' | 'verificando' | 'bloqueado'

/**
 * No app Android com digital disponível e a opção ligada, cobre o app ao abrir e ao voltar
 * depois de 5 min em segundo plano. No navegador, sem biometria ou com APK antigo: não bloqueia.
 */
export function Bloqueio({ children }: { children: ReactNode }) {
  const podeBloquear = isNative && temPluginNativo
  const [estado, setEstado] = useState<Estado>(() => (podeBloquear && bloqueioLigado() ? 'verificando' : 'livre'))
  const [erro, setErro] = useState<string | null>(null)
  const [tentando, setTentando] = useState(false)
  const disponivel = useRef<boolean | null>(null) // biometria disponível neste aparelho
  const saiuEm = useRef<number | null>(null)
  const autenticando = useRef(false)

  const temBiometria = useCallback(async () => {
    if (disponivel.current !== null) return disponivel.current
    try {
      const s = await FinTrack.status()
      disponivel.current = s.biometriaDisponivel === true // APK antigo não informa: não bloqueia
    } catch {
      disponivel.current = false
    }
    return disponivel.current
  }, [])

  const desbloquear = useCallback(async () => {
    if (autenticando.current) return
    autenticando.current = true
    setTentando(true)
    setErro(null)
    try {
      const r = await FinTrack.autenticar({ titulo: 'Desbloquear o FinTrack' })
      if (r.ok) setEstado('livre')
      else {
        setEstado('bloqueado')
        setErro(r.erro ? `Não foi possível confirmar: ${r.erro}` : 'Digital não confirmada.')
      }
    } catch {
      // Método ausente (APK antigo) ou falha do plugin: não prende o usuário fora do app.
      disponivel.current = false
      setEstado('livre')
    } finally {
      autenticando.current = false
      setTentando(false)
    }
  }, [])

  const bloquearSePreciso = useCallback(async () => {
    if (!podeBloquear || !bloqueioLigado()) {
      setEstado('livre')
      return
    }
    if (!(await temBiometria())) {
      setEstado('livre')
      return
    }
    setEstado('bloqueado')
    await desbloquear()
  }, [podeBloquear, temBiometria, desbloquear])

  // Ao abrir.
  useEffect(() => {
    if (estado === 'verificando') bloquearSePreciso()
  }, [])

  // Ao voltar do segundo plano depois de 5 min.
  useEffect(() => {
    if (!podeBloquear) return
    const aoMudar = () => {
      if (document.visibilityState === 'hidden') {
        if (!autenticando.current) saiuEm.current = Date.now()
      } else if (saiuEm.current !== null) {
        const fora = Date.now() - saiuEm.current
        saiuEm.current = null
        if (fora >= TEMPO_FORA_MS) bloquearSePreciso()
      }
    }
    document.addEventListener('visibilitychange', aoMudar)
    return () => document.removeEventListener('visibilitychange', aoMudar)
  }, [podeBloquear, bloquearSePreciso])

  // Opção desligada nos Ajustes: libera na hora.
  useEffect(() => {
    const aoMudar = () => {
      if (!bloqueioLigado()) setEstado('livre')
    }
    window.addEventListener(EVENTO_BLOQUEIO, aoMudar)
    return () => window.removeEventListener(EVENTO_BLOQUEIO, aoMudar)
  }, [])

  const coberto = estado !== 'livre'
  return (
    <>
      <div aria-hidden={coberto || undefined} style={coberto ? { visibility: 'hidden' } : undefined}>
        {children}
      </div>
      {coberto && (
        <div className="f5-bloqueio" role="dialog" aria-modal="true" aria-label="FinTrack bloqueado">
          <Porquinho humor="dormindo" tamanho={150} enfeite />
          <h1>FinTrack bloqueado</h1>
          <p className="muted">Use a digital (ou o bloqueio de tela) para abrir.</p>
          {erro && <p className="error">{erro}</p>}
          <button onClick={desbloquear} disabled={tentando || estado === 'verificando'}>
            {tentando ? 'Aguardando…' : 'Desbloquear'}
          </button>
        </div>
      )}
    </>
  )
}
