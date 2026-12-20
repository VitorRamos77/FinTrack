import type { CapacitorConfig } from '@capacitor/cli'

// O app Android abre o site publicado: mudanças no site chegam ao celular sem instalar APK novo.
// Para testar com o site local (npm run dev), use FINTRACK_URL=http://<ip-do-pc>:5173 ao rodar "npx cap sync".
const url = process.env.FINTRACK_URL ?? 'https://vitorramos77.github.io/FinTrack/'

const config: CapacitorConfig = {
  appId: 'com.fintrack.app',
  appName: 'FinTrack',
  webDir: 'dist',
  server: {
    url,
    cleartext: url.startsWith('http://'),
  },
  android: {
    allowMixedContent: false,
  },
}

export default config
