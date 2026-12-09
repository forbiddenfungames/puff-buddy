import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type: 'json' }
import { resolveProject } from './src/cloud/project.ts'
import { offlineShell } from './scripts/offline-shell.ts'

const { version } = pkg

// Pages uses relative assets for both project and custom-domain URLs.
// Local dev and plain builds default to the site root.
const base = process.env.BASE_PATH || '/'
const buildVersion = process.env.BUILD_NUMBER
  ? `${version}+build.${process.env.BUILD_NUMBER}`
  : version

export default defineConfig(({ mode }) => ({
  base,
  plugins: [react(), offlineShell()],
  define: {
    __APP_VERSION__: JSON.stringify(buildVersion),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __FIREBASE_CONFIG__: JSON.stringify(resolveProject(loadEnv(mode, process.cwd(), 'VITE_FIREBASE_'))),
  },
  server: { port: 5173 },
  build: {
    // The Leafly strain list is a deliberately large, lazily loaded chunk.
    chunkSizeWarningLimit: 600,
  },
}))
