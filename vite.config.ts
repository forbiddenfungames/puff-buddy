import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import pkg from './package.json' with { type: 'json' }
import { resolveProject } from './src/cloud/project.ts'
import { securityPolicy } from './tools/content-security-policy.ts'
import { offlineShell } from './tools/offline-shell.ts'

const { version } = pkg

// Pages uses relative assets for both project and custom-domain URLs.
// Local dev and plain builds default to the site root.
const base = process.env.BASE_PATH || '/'
const buildVersion = process.env.BUILD_NUMBER ? `${version}+build.${process.env.BUILD_NUMBER}` : version

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const project = resolveProject(env)
  const setting = (name: string) => (env.VITE_FIREBASE_DISABLED === 'true' ? '' : env[name]?.trim())
  return {
    base,
    plugins: [
      react(),
      securityPolicy({
        authDomain: project.authDomain,
        measurementId: setting('VITE_FIREBASE_MEASUREMENT_ID'),
        countsUrl: setting('VITE_AGGREGATE_COUNTS_URL'),
        appCheckKey: env.VITE_FIREBASE_APPCHECK_SITE_KEY?.trim(),
      }),
      offlineShell(),
    ],
    define: {
      __APP_VERSION__: JSON.stringify(buildVersion),
      __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
      __FIREBASE_CONFIG__: JSON.stringify(project),
    },
    server: { port: 5173 },
    build: {
      // The Leafly strain list is a deliberately large, lazily loaded chunk.
      chunkSizeWarningLimit: 600,
    },
  }
})
