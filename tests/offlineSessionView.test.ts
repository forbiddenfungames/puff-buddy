import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Session } from '../src/types'
import { projectOfflineSessions } from '../src/cloud/offlineSessionView'
import type { OfflineSessionEntry } from '../src/cloud/offlineSessions'

const session: Session = {
  id: 'my-session',
  date: '2026-12-09',
  grams: 1,
  strain: { name: 'Test', type: 'hybrid' },
  startedAt: 10,
  puffs: [{ n: 1, startedAt: 10, events: [] }],
}
const start: OfflineSessionEntry = { kind: 'start', id: '1', order: 10, session }
const finish: OfflineSessionEntry = {
  kind: 'finish',
  id: '2',
  order: 20,
  origin: 'local',
  session: { ...session, endedAt: 20, puffs: [{ ...session.puffs[0], endedAt: 20 }] },
}

test('a pending finish hides the stale active pointer and retains independently cached notes in history', () => {
  const withNote: Session = {
    ...session,
    puffs: [{ ...session.puffs[0], events: [{ kind: 'note', id: 'a', at: 15, text: 'recorded offline' }] }],
  }
  const store = projectOfflineSessions({ version: 1, active: withNote, sessions: [] }, [start, finish], new Map())
  assert.equal(store.active, null)
  assert.equal(store.sessions[0].endedAt, 20)
  assert.equal(store.sessions[0].puffs[0].endedAt, 20)
  assert.deepEqual(store.sessions[0].puffs[0].events, withNote.puffs[0].events)
})

test('an offline start stays live across partial snapshots and a previous finished session appears only once', () => {
  const next = { ...start, id: '3', order: 30, session: { ...session, id: 'next', startedAt: 30 } }
  const store = projectOfflineSessions(
    { version: 1, active: null, sessions: [finish.session] },
    [start, finish, next],
    new Map(),
  )
  assert.equal(store.active?.id, 'next')
  assert.deepEqual(
    store.sessions.map(s => s.id),
    ['my-session'],
  )
})
