import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

// Normalize Windows checkouts and the console editor's trailing newline.
const rules = (await readFile(new URL('../firestore.rules', import.meta.url), 'utf8')).replace(/\r\n/g, '\n').trim()
const hash = createHash('sha256').update(rules).digest('hex')
const release = JSON.parse(await readFile(new URL('../firestore-rules.release.json', import.meta.url), 'utf8'))
if (release.sha256 !== hash || release.projectId !== 'puff-tracker-7781e') {
  console.error('Firestore rules changed since the recorded production release. Test and publish the rules before deploying the app, then record the verified release in firestore-rules.release.json.')
  console.error(`Current rules SHA-256: ${hash}`)
  process.exitCode = 1
} else {
  console.log(`Firestore rules match the recorded release for ${release.projectId} (${release.publishedAt}).`)
}
