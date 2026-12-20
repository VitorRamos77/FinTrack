import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react()],
  // Caminhos relativos: funciona em https://<usuario>.github.io/FinTrack/ e dentro do app Android.
  base: './',
  define: {
    __BUILD_TIME__: JSON.stringify(
      new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }),
    ),
  },
})
