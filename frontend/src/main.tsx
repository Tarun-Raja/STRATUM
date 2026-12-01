import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router'
import '@fontsource-variable/geist'
import '@fontsource-variable/space-grotesk'
import '@fontsource/ibm-plex-mono/latin-400.css'
import './styles/index.css'
import App from './app/App'

const root = document.getElementById('root')
if (!root) throw new Error('STRATUM root is missing')
createRoot(root).render(<StrictMode><BrowserRouter><App /></BrowserRouter></StrictMode>)
