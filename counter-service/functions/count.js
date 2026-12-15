// @ts-check
/**
 * The D1 surface this function uses. On Cloudflare `run` returns a promise.
 * @typedef {{ run(): unknown }} Statement
 * @typedef {{ COUNTS: { prepare(sql: string): Statement & { bind(value: string): Statement } } }} Env
 */

const website = 'https://puff.forbiddenfungames.com'
const endpoint = 'https://counts.forbiddenfungames.com/count'
const events = new Set([
  'app_opened',
  'journal_started',
  'journal_finished',
  'journal_resumed',
  'history_searched',
  'statistics_opened',
])
const maxBytes = 32
const increment = `
  INSERT INTO daily_counts(day, event, total) VALUES (date('now'), ?, 1)
  ON CONFLICT(day, event) DO UPDATE SET total = total + 1
  WHERE total < 2147483647
`
const incrementAppOpen = `
  INSERT INTO daily_app_opens(day, total) VALUES (date('now'), 1)
  ON CONFLICT(day) DO UPDATE SET total = total + 1
  WHERE total < 2147483647
`

/**
 * A streaming request need not have a Content-Length header. Cap actual bytes before decoding.
 * @param {ReadableStream<Uint8Array> | null} body
 */
async function readEvent(body) {
  if (!body) return null
  const bytes = new Uint8Array(maxBytes)
  const reader = body.getReader()
  let length = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value.byteLength > maxBytes - length) {
        await reader.cancel()
        return null
      }
      bytes.set(value, length)
      length += value.byteLength
    }
    const event = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(0, length))
    return events.has(event) ? event : null
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

/** @param {{ request: Request, env: Env }} context */
export async function onRequest({ request, env }) {
  /** @type {Record<string, string>} */
  const headers = { 'Cache-Control': 'no-store', Vary: 'Origin' }
  /** @param {number} status */
  const reply = status => new Response(null, { status, headers })
  if (request.url !== endpoint) return reply(404)
  if (request.headers.get('Origin') !== website) return reply(403)
  headers['Access-Control-Allow-Origin'] = website
  if (request.method !== 'POST') {
    headers.Allow = 'POST'
    return reply(405)
  }
  if (request.headers.has('Cookie') || request.headers.has('Authorization') || request.headers.has('Referer'))
    return reply(400)
  if (request.headers.get('Sec-GPC') === '1') return reply(204)
  if (!/^text\/plain(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('Content-Type') || '')) return reply(415)
  if (Number(request.headers.get('Content-Length')) > maxBytes) return reply(413)
  const event = await readEvent(request.body)
  if (!event) return reply(400)

  try {
    const statement =
      event === 'app_opened' ? env.COUNTS.prepare(incrementAppOpen) : env.COUNTS.prepare(increment).bind(event)
    await statement.run()
    return reply(204)
  } catch {
    return reply(503)
  }
}
