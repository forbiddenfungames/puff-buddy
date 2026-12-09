import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { onRequest } from '../counter-service/functions/count.js'

const service = 'https://counts.forbiddenfungames.com/count'
const allowedOrigin = 'https://puff.forbiddenfungames.com'
const migration = new URL('../counter-service/migrations/0001_daily_counts.sql', import.meta.url)

function post(event: string, headers = {}, url = service) {
  return new Request(url, { method: 'POST', headers: { Origin: allowedOrigin, 'Content-Type': 'text/plain;charset=UTF-8', ...headers }, body: event })
}

function storage() {
  const db = new DatabaseSync(':memory:')
  db.exec(readFileSync(migration, 'utf8'))
  const env = { COUNTS: { prepare: (sql: string) => ({ bind: (value: string) => ({ run: () => db.prepare(sql).run(value) }) }) } }
  return { db, send: (request: Request): Promise<Response> => onRequest({ request, env }) }
}

test('daily report counts actions atomically and includes zeroes for unused features', async () => {
  const { db, send } = storage()
  try {
    await Promise.all(Array.from({ length: 20 }, async () => {
      const response = await send(post('journal_started'))
      assert.equal(response.status, 204)
      assert.equal(response.headers.get('access-control-allow-origin'), allowedOrigin)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.equal(await response.text(), '')
    }))
    for (const action of ['journal_finished', 'journal_resumed', 'statistics_opened']) assert.equal((await send(post(action))).status, 204)
    const view = db.prepare('SELECT * FROM daily_usage_report').all().map(row => ({ ...row }))
    assert.deepEqual(view, [{ day: new Date().toISOString().slice(0, 10), journal_started: 20, journal_finished: 1, journal_resumed: 1, history_searched: 0, statistics_opened: 1 }])
    assert.deepEqual(db.prepare('PRAGMA table_info(daily_counts)').all().map(row => row.name), ['day', 'event', 'total'])
  } finally { db.close() }
})

test('rejects unknown actions, identifying fields and cross-site requests without storing anything', async () => {
  const { db, send } = storage()
  try {
    const invalid = [
      new Request(service), post('history_searched', { Origin: '' }), post('history_searched', { Origin: 'https://elsewhere.test' }),
      post('history_searched', { Authorization: 'Bearer test' }), post('history_searched', { Cookie: 'id=test' }),
      post('history_searched', { Referer: allowedOrigin + '/private' }), post('history_searched', {}, service + '?term=test'),
      post('history_searched', {}, 'https://example.pages.dev/count'), post('not_an_event'), post('history_searched\n'),
      post('{"event":"history_searched","id":"test"}'), post('history_searched', { 'Content-Type': 'application/json' }),
      post('x'.repeat(1000)), post('history_searched', { 'Content-Length': '110' }),
    ]
    for (const req of invalid) assert.ok((await send(req)).status >= 400, `${req.method} ${req.url}`)
    assert.equal((await send(post('history_searched', { 'Sec-GPC': '1' }))).status, 204)
    assert.equal((await send(new Request(service + '/report'))).status, 404)
    assert.deepEqual(db.prepare('SELECT * FROM daily_counts').all(), [])
  } finally { db.close() }
})

test('saturates the daily total and handles unavailable storage without logging request details', async () => {
  const { db, send } = storage()
  db.exec("INSERT INTO daily_counts VALUES(date('now'), 'history_searched', 2147483647)")
  assert.equal((await send(post('history_searched'))).status, 204)
  assert.equal(db.prepare('SELECT total FROM daily_counts').get()?.total, 2147483647)
  db.close()
  const unavailable = await send(post('history_searched'))
  assert.equal(unavailable.status, 503)
  assert.equal(await unavailable.text(), '')
})
