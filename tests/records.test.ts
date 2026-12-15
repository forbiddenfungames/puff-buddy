import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { DocumentSnapshot, QueryDocumentSnapshot } from 'firebase/firestore'
import { damageMessage, JournalReader, readEvent, readPuff, readSession } from '../src/cloud/records'

const session = {
  id: 's',
  date: '2026-09-21',
  strain: { name: 'Garden Mix', type: 'hybrid', custom: true },
  grams: 0.5,
  startedAt: 1000,
  endedAt: 2000,
  lastPuff: 1,
  deleted: false,
}
const puff = { sessionId: 's', sessionKey: 'key', n: 1, startedAt: 1000, endedAt: 2000 }
const mood = { id: 'm', at: 1500, kind: 'mood', emoji: '😌', label: 'Relaxed' }
const note = { id: 'n', at: 1600, kind: 'note', text: 'hi' }
const entry = (event: unknown, rest = {}) => ({
  sessionId: 's',
  sessionKey: 'key',
  puff: 1,
  deleted: false,
  event,
  ...rest,
})
const without = (record: object, field: string) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== field))

const row = (id: string, data: Record<string, unknown>) =>
  ({ id, data: () => data, get: (field: string) => data[field] }) as unknown as DocumentSnapshot & QueryDocumentSnapshot
function journal(sessions: object[], puffs: object[], events: object[], active: string | null = null) {
  const reader = new JournalReader()
  sessions.forEach((data, i) => reader.addSession(row('session-' + i, data as Record<string, unknown>)))
  reader.addPuffs(puffs.map((data, i) => row('puff-' + i, data as Record<string, unknown>)))
  reader.addEvents(events.map(data => readEvent(data) as Parameters<JournalReader['addEvents']>[0][number]))
  return reader.read(active)
}

test('complete, legacy and running sessions are all readable', () => {
  assert.deepEqual(readSession(session), session)
  for (const extra of [{ puffNumbers: [1] }, { puffNumbers: [] }, { lifecycleRevision: 2 }, { endedAt: null }])
    assert.deepEqual(readSession({ ...session, ...extra }), { ...session, ...extra })
  assert.deepEqual(readSession(without(session, 'deleted')), session, 'older records have no deletion flag')
  assert.deepEqual(readSession({ ...session, unknown: 'field' }), session)
  assert.deepEqual(readSession({ ...session, deleted: true }), { id: 's', deleted: true })
})

test('unusual values that the app can still show are kept', () => {
  for (const odd of [{ date: 'yesterday' }, { grams: 0 }, { strain: { name: '', type: 'hybrid' } }])
    assert.ok(readSession({ ...session, ...odd }), JSON.stringify(odd))
  const renamed = readSession({ ...session, strain: { name: 'Haze', type: 'constructor', custom: 'yes' } })
  assert.deepEqual(renamed && 'strain' in renamed && renamed.strain, { name: 'Haze', type: 'unknown' })
})

test('sessions that would break the journal are damaged', () => {
  for (const field of ['id', 'date', 'strain', 'grams', 'startedAt', 'endedAt', 'lastPuff'])
    assert.equal(readSession(without(session, field)), null, 'without ' + field)
  for (const bad of [
    { strain: 'Haze' },
    { strain: {} },
    { strain: { name: 7, type: 'hybrid' } },
    { grams: NaN },
    { startedAt: 1e300 },
    { endedAt: '2000' },
    { lastPuff: 1.5 },
    { lastPuff: -1 },
    { puffNumbers: 'all' },
    { puffNumbers: [1, '2'] },
    { lifecycleRevision: 'x' },
  ])
    assert.equal(readSession({ ...session, ...bad }), null, JSON.stringify(bad))
  for (const value of [undefined, null, 'text', []]) assert.equal(readSession(value), null)
})

test('puffs need an owner, a number and usable times', () => {
  assert.deepEqual(readPuff(puff), without(puff, 'sessionKey'))
  assert.ok(readPuff({ ...puff, endedAt: null }))
  for (const bad of [
    { sessionId: 1 },
    { n: 0 },
    { n: '1' },
    { startedAt: null },
    { endedAt: undefined },
    { endedAt: Infinity },
  ])
    assert.equal(readPuff({ ...puff, ...bad }), null, JSON.stringify(bad))
})

test('moods, notes, encrypted notes and deletions are readable, and anything else is damaged', () => {
  const sealed = { ...without(note, 'text'), sealed: { v: 1 } }
  for (const event of [mood, note, { ...note, groupId: 'g' }, sealed]) {
    const read = readEvent(entry(event))
    assert.deepEqual('event' in read && read.event, event)
  }
  assert.deepEqual(readEvent(entry(undefined, { deleted: true })), { deleted: true, sessionId: 's', puff: 1 })
  for (const event of [
    undefined,
    'text',
    { ...mood, kind: 'other' },
    without(mood, 'label'),
    without(note, 'text'),
    { ...note, at: 'now' },
    { ...note, groupId: 3 },
    { ...sealed, sealed: 'x' },
  ])
    assert.deepEqual(readEvent(entry(event)), { damaged: true, sessionId: 's', puff: 1 }, JSON.stringify(event))
})

test('one damaged session leaves the others in place', () => {
  const { store, damage } = journal([{ ...session, strain: null }, session], [puff], [entry(note)])
  assert.deepEqual(
    store.sessions.map(s => s.puffs[0].events.length),
    [1],
  )
  assert.deepEqual(damage, { sessions: ['session-0'], entries: 0 })
})

test('a damaged entry is skipped and its session still opens', () => {
  const { store, damage } = journal([session], [puff], [entry(mood), entry(without(note, 'text'))])
  assert.deepEqual(store.sessions[0].puffs[0].events, [mood])
  assert.deepEqual(damage, { sessions: [], entries: 1 })
})

test('a damaged puff hides its session, unless an edit had already removed it', () => {
  const broken = { ...puff, n: 2, startedAt: null }
  const missing = journal([{ ...session, lastPuff: 2 }], [puff, broken], [])
  assert.equal(missing.store.sessions.length, 0)
  assert.equal(missing.damage?.sessions.length, 1)

  const edited = journal([{ ...session, lastPuff: 2, puffNumbers: [1] }], [puff, broken], [entry('bad', { puff: 2 })])
  assert.equal(edited.store.sessions.length, 1)
  assert.equal(edited.damage, undefined)
})

test('deleted or still-loading sessions are not reported as damaged', () => {
  assert.equal(journal([{ id: 's', deleted: true }], [], [entry('bad')]).damage, undefined)
  assert.equal(journal([session], [], []).damage, undefined)
})

test('the notice counts what is missing', () => {
  assert.equal(damageMessage({ sessions: [], entries: 0 }), '')
  assert.match(damageMessage({ sessions: ['a'], entries: 0 }), /^1 session in your account has damaged data/)
  assert.match(damageMessage({ sessions: [], entries: 2 }), /^2 entries in your account have damaged data/)
})
