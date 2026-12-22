import { Capacitor, registerPlugin, SystemBars, SystemBarsStyle } from '@capacitor/core'

export type StatusCaptura = {
  permissao: boolean
  configurado: boolean
  pendentes: number
  ultimaCaptura: number
  ultimoEnvio: number
  ultimoErro: string | null
  pacotes: string[]
  vistos: string[]
  semRestricaoBateria: boolean
  androidSdk: number
  permissaoAvisos: boolean
  biometriaDisponivel: boolean
}

export interface FinTrackPlugin {
  status(): Promise<StatusCaptura>
  configurar(opts: { endpoint: string; apiKey: string; token: string }): Promise<void>
  desconfigurar(): Promise<void>
  definirPacotes(opts: { pacotes: string[] }): Promise<void>
  enviarAgora(): Promise<void>
  abrirPermissao(): Promise<void>
  abrirInfoDoApp(): Promise<void>
  abrirBateria(): Promise<void>
  /** Android 13+: pede permissão para mostrar avisos do FinTrack. */
  pedirPermissaoAvisos(): Promise<{ permitido: boolean }>
  /** Busca já os avisos pendentes no servidor (o app também busca sozinho a cada 15 min). */
  buscarAvisos(): Promise<void>
  /** Digital (ou PIN da tela no Android 11+). */
  autenticar(opts?: { titulo?: string }): Promise<{ ok: boolean; erro?: string }>
}

export const FinTrack = registerPlugin<FinTrackPlugin>('FinTrack')

/** true dentro do app Android; false no navegador. */
export const isNative = Capacitor.isNativePlatform()

/** false quando o APK instalado é anterior à Fase 1 (sem o leitor de notificações). */
export const temPluginNativo = isNative && Capacitor.isPluginAvailable('FinTrack')

/** O visual é sempre claro: relógio e bateria em preto, mesmo com o celular no modo escuro. */
export function barrasDoSistemaClaras() {
  if (isNative && Capacitor.isPluginAvailable('SystemBars')) SystemBars.setStyle({ style: SystemBarsStyle.Light }).catch(() => {})
}

export const APK_URL = 'https://github.com/VitorRamos77/FinTrack/releases/download/android-latest/FinTrack.apk'

const NOMES: Record<string, string> = {
  'br.com.intermedium': 'Inter',
  'br.com.bb.android': 'Banco do Brasil',
  'com.samsung.android.spay': 'Samsung Wallet',
}

export const nomeDoApp = (pacote: string) => NOMES[pacote] ?? pacote
