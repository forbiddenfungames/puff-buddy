import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type: 'json' }

const { version } = pkg

// Pages uses relative assets for both project and custom-domain URLs.
// Local dev and plain builds default to the site root.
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
