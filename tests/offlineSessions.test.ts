import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { Session } from '../src/types'
import { clearAccountDeviceCopies } from '../src/cloud/deviceRecovery'
import {
  acknowledgeOfflineSession,
  appendOfflineSession,
  isOfflineSessionStorageKey,
  readOfflineSessions,
  replayOfflineSessions,
} from '../src/cloud/offlineSessions'

let storage: Map<string, string>
beforeEach(() => {
  storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return storage.size
      },
      key: (i: number) => [...storage.keys()][i] ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, value)
      },
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => {
        storage.delete(key)
      },
    },
  })
})

const session: Session = {
  id: 'one',
  date: '2026-07-12',
  strain: { name: 'Test', type: 'hybrid' },
  grams: 1,
  startedAt: 100,
  puffs: [{ n: 1, startedAt: 100, events: [{ id: 'note', kind: 'note', at: 101, text: 'private text' }] }],
}
const finished: Session = { ...session, endedAt: 120, puffs: [{ ...session.puffs[0], endedAt: 120 }] }

test('a reload keeps the order of starting, finishing and starting again with the same clock reading', t => {
  t.mock.method(Date, 'now', () => 130)
  const first = appendOfflineSession('a', { kind: 'start', session })
  const end = appendOfflineSession('a', { kind: 'finish', session: finished, origin: 'local' })
  const next = appendOfflineSession('a', { kind: 'start', session: { ...session, id: 'two' } })
  assert.deepEqual(
    readOfflineSessions('a').map(row => row.id),
    [first.id, end.id, next.id],
  )
  assert.deepEqual(readOfflineSessions('a')[1].session.puffs, [{ n: 1, startedAt: 100, endedAt: 120, events: [] }])
  assert.ok([...storage.values()].every(value => !value.includes('private text')))
  assert.equal(session.puffs[0].events.length, 1)

  // An old tab acknowledges its snapshot after another tab has finished the session.
  acknowledgeOfflineSession('a', first)
  acknowledgeOfflineSession('a', first)
  assert.deepEqual(
    readOfflineSessions('a').map(row => row.id),
    [end.id, next.id],
  )
})

test('account changes and Forget this device isolate pending work, including similar-looking user IDs', () => {
  const first = appendOfflineSession('user', { kind: 'start', session })
  const [key] = storage.keys()
  const second = appendOfflineSession('user:other', { kind: 'finish', session: finished, origin: 'cloud' })
  assert.equal(isOfflineSessionStorageKey('user', key), true)
  assert.equal(isOfflineSessionStorageKey('user:other', key), false)
  assert.equal(isOfflineSessionStorageKey('user', null), true)
  assert.equal(isOfflineSessionStorageKey('user', 'puff-tracker.v1'), false)
  assert.deepEqual(readOfflineSessions('user'), [first])
  acknowledgeOfflineSession('user', second)
  clearAccountDeviceCopies('user')
  assert.deepEqual(readOfflineSessions('user'), [])
  assert.deepEqual(readOfflineSessions('user:other'), [second])
})

test('unreadable pending data is reported and kept for recovery until explicitly cleared', () => {
  appendOfflineSession('user', { kind: 'start', session })
  const [key] = storage.keys()
  storage.set(key, '{')
  assert.throws(() => readOfflineSessions('user'), /offline session/i)
  assert.equal(storage.get(key), '{')
  clearAccountDeviceCopies('user')
  assert.deepEqual(readOfflineSessions('user'), [])
})

test('completed work replays as one finish before an open start, even when its start was acknowledged previously', async () => {
  appendOfflineSession('a', { kind: 'start', session: { ...session, id: 'still-open' } })
  appendOfflineSession('a', { kind: 'start', session })
  appendOfflineSession('a', { kind: 'finish', session: finished, origin: 'local' })
  appendOfflineSession('a', { kind: 'finish', session: { ...finished, id: 'remote' }, origin: 'cloud' })
  const calls: unknown[] = []
  await replayOfflineSessions(
    'a',
    {
      async reconcileOfflineSession(s, origin) {
        calls.push([s.id, s.endedAt, origin])
        return s.endedAt === undefined ? 'active' : 'finished'
      },
    },
    () => true,
    () => {},
  )
  assert.deepEqual(calls, [
    ['one', 120, 'local'],
    ['remote', 120, 'cloud'],
    ['still-open', undefined, 'local'],
  ])
  assert.deepEqual(readOfflineSessions('a'), [])
})

test('a finish arriving while its start syncs is retained and replayed next', async () => {
  appendOfflineSession('a', { kind: 'start', session })
  const observed: string[] = []
  await replayOfflineSessions(
    'a',
    {
      async reconcileOfflineSession(s) {
        if (s.endedAt === undefined) {
          appendOfflineSession('a', { kind: 'finish', session: finished, origin: 'local' })
          return 'active'
        }
        return 'finished'
      },
    },
    () => true,
    result => observed.push(result),
  )
  assert.deepEqual(observed, ['active', 'finished'])
  assert.deepEqual(readOfflineSessions('a'), [])
})

test('a saved finish still identifies the same resumed session after a reload', () => {
  const resumed = { ...finished, lifecycleRevision: 3 }
  appendOfflineSession('a', { kind: 'finish', session: resumed, origin: 'cloud' })
  assert.equal(readOfflineSessions('a')[0].session.lifecycleRevision, 3)
})

test('interrupted sync or an account switch never acknowledges or discards pending work', async () => {
  const pending = appendOfflineSession('a', { kind: 'finish', session: finished, origin: 'local' })
  let acknowledgements = 0,
    current = true
  await assert.rejects(
    replayOfflineSessions(
      'a',
      {
        async reconcileOfflineSession() {
          throw new Error('Connection lost')
        },
      },
      () => current,
      () => acknowledgements++,
    ),
    /Connection lost/,
  )
  assert.deepEqual(readOfflineSessions('a'), [pending])
  await replayOfflineSessions(
    'a',
    {
      async reconcileOfflineSession() {
        current = false
        return 'finished'
      },
    },
    () => current,
    () => acknowledgements++,
  )
  assert.equal(acknowledgements, 0)
  assert.deepEqual(readOfflineSessions('a'), [pending])
})
