import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/familjen-grotesk/index.css'
import './index.css'
import './visual/visual.css'
import App from './App.tsx'
import { barrasDoSistemaClaras } from './lib/native'

barrasDoSistemaClaras()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
