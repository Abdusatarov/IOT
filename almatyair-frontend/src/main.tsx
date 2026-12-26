import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import DesignPreview from './DesignPreview.tsx'
import './design-system.css'
import './shell.css'

// Optional webfonts load after boot without delaying the first rendered content.
// Offline or blocked font services leave the system fallback usable.
const fonts=document.createElement('link')
fonts.rel='stylesheet'
fonts.href='https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap'
fonts.media='print'
fonts.addEventListener('load',()=>{fonts.media='all'})
document.head.append(fonts)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {new URLSearchParams(window.location.search).has('design-system') ? <DesignPreview /> : <App />}
  </StrictMode>,
)
