import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

test('only the app shell and published static files use the offline cache', async () => {
  const scope = 'https://example.test/puff-buddy/'
  const listeners = new Map<string, (event: unknown) => void>()
  const matches: string[] = []
  let storageAvailable = true
  const network: Request[] = []
  const worker = readFileSync(new URL('../src/sw/offline-worker.js', import.meta.url), 'utf8')
  runInNewContext(worker, {
    offlineBuild: { revision: 'test', shell: ['index.html', 'assets/main.js'], optional: ['assets/a.js'] },
    self: {
      registration: { scope },
      addEventListener: (type: string, handler: (event: unknown) => void) => listeners.set(type, handler),
    },
    URL,
    Request,
    caches: {
      open: async () => {
        if (!storageAvailable) throw new Error('Storage unavailable')
        return {
          match: async (url: string) => {
            matches.push(url)
            return new Response('cached')
          },
        }
      },
    },
    fetch: async (req: Request) => {
      network.push(req)
      return new Response('online')
    },
  })

  const fetchEvent = async (url: string, mode = 'cors', method = 'GET') => {
    let response: Promise<Response> | undefined
    listeners.get('fetch')!({
      request: { url, mode, method },
      respondWith: (value: Promise<Response>) => {
        response = value
      },
    })
    return response && (await response).text()
  }
  assert.equal(await fetchEvent(scope + '?from=shortcut', 'navigate'), 'cached')
  assert.equal(await fetchEvent(scope + 'assets/a.js'), 'cached')
  assert.deepEqual(matches, [scope + 'index.html', scope + 'assets/a.js'])
  for (const url of [
    scope + 'api/journal',
    scope + 'assets/main.js?token=abcd',
    scope + '__/auth/handler',
    'https://example.test/other-app/',
    'https://firestore.googleapis.com/v1/projects/test',
  ]) {
    assert.equal(await fetchEvent(url), undefined)
  }
  assert.equal(await fetchEvent(scope + 'assets/main.js', 'cors', 'POST'), undefined)
  storageAvailable = false
  assert.equal(await fetchEvent(scope, 'navigate'), 'online')
  assert.deepEqual(
    network.map(request => [request.url, request.credentials]),
    [[scope + 'index.html', 'omit']],
  )
})
