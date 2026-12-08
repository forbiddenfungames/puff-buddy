import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { loadEnv } from 'vite'
import { resolveProject } from '../src/cloud/project.ts'

// Use the same production environment, exact opt-out and configuration as Vite.
const env = loadEnv('production', process.cwd(), 'VITE_FIREBASE_')
if (env.VITE_FIREBASE_DISABLED === 'true') {
  console.log('Device-only build. Firebase sync is disabled.')
  process.exit(0)
}
const project = resolveProject({
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  appId: env.VITE_FIREBASE_APP_ID,
})
if (!project) {
  console.error('Incomplete Firebase project configuration. Set all four project variables together.')
  process.exit(1)
}

// Normalize Windows checkouts and the console editor's trailing newline.
const rules = (await readFile(new URL('../firestore.rules', import.meta.url), 'utf8')).replace(/\r\n/g, '\n').trim()
const hash = createHash('sha256').update(rules).digest('hex')
const release = JSON.parse(await readFile(new URL('../firestore-rules.release.json', import.meta.url), 'utf8'))
const target = project.projectId
if (release.sha256 !== hash || release.projectId !== target) {
  console.error('The rules or target project differ from the recorded release. Test and publish the rules before deploying the app, then record the verified release in firestore-rules.release.json.')
  console.error(`Target project: ${target}. Current rules SHA-256: ${hash}`)
  process.exitCode = 1
} else {
  console.log(`Firestore rules match the recorded release for ${release.projectId} (${release.publishedAt}).`)
}
