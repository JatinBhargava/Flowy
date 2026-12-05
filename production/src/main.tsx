import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { sweep } from './lib/store'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// clear saved copies older than 7 days once the page is idle (never delays the first paint)
const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 3000))
idle(() => void sweep())
