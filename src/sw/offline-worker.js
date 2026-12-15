// The build prepends offlineBuild with this release's static file names.
const sw = /** @type {ServiceWorkerGlobalScope} */ (/** @type {unknown} */ (self))
const scope = sw.registration.scope
const prefix = 'puff-buddy-static:' + scope + ':'
const cacheName = prefix + offlineBuild.revision
/** @param {string} file */
const absolute = file => new URL(file, scope).href
const index = absolute('index.html')
const files = new Set([...offlineBuild.shell, ...offlineBuild.optional].map(absolute))

sw.addEventListener('install', event => {
  const requests = offlineBuild.shell.map(
    file =>
      new Request(absolute(file), {
        cache: 'reload',
        credentials: 'omit',
        redirect: 'error',
      }),
  )
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(requests)))
})

// Use the normal waiting phase so open tabs keep their matching shell and chunks.
sw.addEventListener('activate', event => {
  event.waitUntil(
    (async () => {
      const old = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName)
      await Promise.all(old.map(key => caches.delete(key)))
      await sw.clients.claim()
    })(),
  )
})

sw.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  const path = url.origin + url.pathname
  const isJournal = request.mode === 'navigate' && (path === scope || path === index)
  const file = isJournal ? index : url.href
  if (!files.has(file)) return

  event.respondWith(
    (async () => {
      const cache = await caches.open(cacheName).catch(() => undefined)
      const cached = await cache?.match(file).catch(() => undefined)
      if (cached) return cached
      const response = await fetch(new Request(file, { credentials: 'omit', redirect: 'error' }))
      if (cache && response.ok) {
        // The fetch still succeeds if the browser is out of room for an optional file.
        event.waitUntil(cache.put(file, response.clone()).catch(() => {}))
      }
      return response
    })(),
  )
})
