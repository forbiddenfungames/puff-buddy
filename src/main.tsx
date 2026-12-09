import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { aggregateCounts } from './aggregateCounts'
import '@fontsource-variable/azeret-mono'
import '@fontsource-variable/bricolage-grotesque/standard.css'
import '@fontsource-variable/instrument-sans'
import '@fontsource-variable/instrument-sans/wght-italic.css'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

aggregateCounts.trackAppOpen()

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('./sw.js').catch(() => {
    // The online journal still works in browsers that block offline storage.
  })
}
