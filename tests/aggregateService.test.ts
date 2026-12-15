import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { onRequest } from '../counter-service/functions/count.js'

const service = 'https://counts.forbiddenfungames.com/count'
const allowedOrigin = 'https://puff.forbiddenfungames.com'
const migrations = new URL('../counter-service/migrations/', import.meta.url)

function post(event: string, headers = {}, url = service) {
  return new Request(url, {
    method: 'POST',
    headers: { Origin: allowedOrigin, 'Content-Type': 'text/plain;charset=UTF-8', ...headers },
    body: event,
  })
}

function storage(seedOriginal?: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(':memory:')
  for (const migration of readdirSync(migrations)
    .filter(file => file.endsWith('.sql'))
    .sort()) {
    db.exec(readFileSync(new URL(migration, migrations), 'utf8'))
    if (migration === '0001_daily_counts.sql') seedOriginal?.(db)
  }
  const env = {
    COUNTS: {
      prepare: (sql: string) => ({
        bind: (value: string) => ({ run: () => db.prepare(sql).run(value) }),
        run: () => db.prepare(sql).run(),
      }),
    },
  }
  return { db, send: (request: Request): Promise<Response> => onRequest({ request, env }) }
}

test('daily report counts actions atomically and includes zeroes for unused features', async () => {
  const { db, send } = storage()
  try {
    await Promise.all(
      Array.from({ length: 20 }, async () => {
        const response = await send(post('journal_started'))
        assert.equal(response.status, 204)
        assert.equal(response.headers.get('access-control-allow-origin'), allowedOrigin)
        assert.equal(response.headers.get('cache-control'), 'no-store')
        assert.equal(await response.text(), '')
      }),
    )
    for (const action of ['journal_finished', 'journal_resumed', 'statistics_opened'])
      assert.equal((await send(post(action))).status, 204)
    assert.equal((await send(post('app_opened'))).status, 204)
    assert.equal((await send(post('app_opened'))).status, 204)
    const view = db
      .prepare('SELECT * FROM daily_usage_report')
      .all()
      .map(row => ({ ...row }))
    assert.deepEqual(view, [
      {
        day: new Date().toISOString().slice(0, 10),
        journal_started: 20,
        journal_finished: 1,
        journal_resumed: 1,
        history_searched: 0,
        statistics_opened: 1,
        app_opened: 2,
      },
    ])
    assert.deepEqual(
      db
        .prepare('PRAGMA table_info(daily_counts)')
        .all()
        .map(row => row.name),
      ['day', 'event', 'total'],
    )
  } finally {
    db.close()
  }
})

test('upgrading preserves historical totals and distinguishes unmeasured days from zero opens', async () => {
  const { db, send } = storage(original => {
    original.exec(
      "INSERT INTO daily_counts VALUES ('2020-01-01', 'journal_started', 17), ('2020-01-03', 'statistics_opened', 4)",
    )
  })
  try {
    const recent = () =>
      db
        .prepare('SELECT * FROM daily_usage_report ORDER BY day')
        .all()
        .map(row => ({ ...row }))
    assert.deepEqual(
      recent().map(row => row.app_opened),
      [null, null],
    )
    assert.equal(recent()[0].journal_started, 17)
    assert.equal(recent()[1].statistics_opened, 4)
    db.exec("INSERT INTO daily_app_opens VALUES ('2020-01-02', 3)")
    assert.deepEqual(
      recent().map(row => [row.day, row.app_opened]),
      [
        ['2020-01-01', null],
        ['2020-01-02', 3],
        ['2020-01-03', 0],
      ],
    )
    assert.deepEqual(recent()[1], {
      day: '2020-01-02',
      journal_started: 0,
      journal_finished: 0,
      journal_resumed: 0,
      history_searched: 0,
      statistics_opened: 0,
      app_opened: 3,
    })
    assert.equal((await send(post('app_opened'))).status, 204)
    assert.equal(recent().at(-1)?.app_opened, 1)
  } finally {
    db.close()
  }
})

test('rejects unknown actions, identifying fields and cross-site requests without storing anything', async () => {
  const { db, send } = storage()
  try {
    const invalid = [
      new Request(service),
      post('history_searched', { Origin: '' }),
      post('history_searched', { Origin: 'https://elsewhere.test' }),
      post('history_searched', { Authorization: 'Bearer test' }),
      post('history_searched', { Cookie: 'id=test' }),
      post('history_searched', { Referer: allowedOrigin + '/private' }),
      post('history_searched', {}, service + '?term=test'),
      post('history_searched', {}, 'https://example.pages.dev/count'),
      post('not_an_event'),
      post('history_searched\n'),
      post('app_opened/1234'),
      post('{"event":"history_searched","id":"test"}'),
      post('history_searched', { 'Content-Type': 'application/json' }),
      post('x'.repeat(1000)),
      post('history_searched', { 'Content-Length': '110' }),
    ]
    for (const req of invalid) assert.ok((await send(req)).status >= 400, `${req.method} ${req.url}`)
    assert.equal((await send(post('history_searched', { 'Sec-GPC': '1' }))).status, 204)
    assert.equal((await send(post('app_opened', { 'Sec-GPC': '1' }))).status, 204)
    assert.equal((await send(new Request(service + '/report'))).status, 404)
    assert.deepEqual(db.prepare('SELECT * FROM daily_usage_report').all(), [])
  } finally {
    db.close()
  }
})

test('saturates the daily total and handles unavailable storage without logging request details', async () => {
  const { db, send } = storage()
  db.exec("INSERT INTO daily_counts VALUES(date('now'), 'history_searched', 2147483647)")
  assert.equal((await send(post('history_searched'))).status, 204)
  assert.equal(db.prepare('SELECT total FROM daily_counts').get()?.total, 2147483647)
  db.exec("INSERT INTO daily_app_opens VALUES(date('now'), 2147483647)")
  assert.equal((await send(post('app_opened'))).status, 204)
  assert.equal(db.prepare('SELECT total FROM daily_app_opens').get()?.total, 2147483647)
  db.close()
  const unavailable = await send(post('history_searched'))
  assert.equal(unavailable.status, 503)
  assert.equal(await unavailable.text(), '')
})
