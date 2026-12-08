import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type: 'json' }

const { version } = pkg

// BASE_PATH is set by the GitHub Pages workflow (the site lives under
// /puff-tracker/ there). Local dev and plain builds stay at the root.
const base = process.env.BASE_PATH || '/'
const buildVersion = process.env.BUILD_NUMBER
  ? `${version}+build.${process.env.BUILD_NUMBER}`
  : version

export default defineConfig({
  base,
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(buildVersion),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  server: { port: 5173 },
  build: {
    // The Leafly strain list is a deliberately large, lazily loaded chunk.
    chunkSizeWarningLimit: 600,
  },
})
