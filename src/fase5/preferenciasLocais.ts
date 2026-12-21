// Preferência da digital fica no aparelho (cada celular decide).
const CHAVE = 'fintrack.bloqueio'
export const EVENTO_BLOQUEIO = 'fintrack:bloqueio-mudou'

/** Padrão: ligada. */
export function bloqueioLigado(): boolean {
  try {
    return localStorage.getItem(CHAVE) !== 'desligado'
  } catch {
    return true
  }
}

export function definirBloqueio(ligado: boolean) {
  try {
    localStorage.setItem(CHAVE, ligado ? 'ligado' : 'desligado')
  } catch {
    /* sem localStorage: fica o padrão */
  }
  window.dispatchEvent(new Event(EVENTO_BLOQUEIO))
}

/** Erro de método nativo que não existe no APK instalado (versão antiga). */
export function ehNaoImplementado(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null
  return err?.code === 'UNIMPLEMENTED' || /not implemented|unimplemented|não implementad/i.test(err?.message ?? '')
}
