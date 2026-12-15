import './register'
import { calls, failure, goOffline, goOnline, resetCloud, server, settle } from './fakeCloud'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, renderHook } from '@testing-library/react'
import { exportJSON } from '../../src/dataio'
import type { View } from '../../src/navigation'
import type { Session, Store } from '../../src/types'
import { deviceCopies } from '../../src/cloud/deviceRecovery'
import { readOfflineSessions } from '../../src/cloud/offlineSessions'

const { useCloudStore } = await import('../../src/cloud/useCloudStore')
type Cloud = ReturnType<typeof useCloudStore>

afterEach(resetCloud)

const start = 1_790_000_000_000
const input = { date: '2026-09-21', strain: { name: 'Garden Mix', type: 'unknown' as const, custom: true }, grams: 1 }
const live = (id = 'live'): Session => ({
  ...input,
  id,
  startedAt: start,
  puffs: [{ n: 1, startedAt: start, events: [] }],
})
const finished = (id: string, startedAt = start): Session => ({
  ...input,
  id,
  startedAt,
  endedAt: startedAt + 60_000,
  puffs: [{ n: 1, startedAt, endedAt: startedAt + 60_000, events: [] }],
})
const view = {
  session: { name: 'session' },
  history: { name: 'history' },
  statistics: { name: 'history', tab: 'statistics' },
  detail: (id: string): View => ({ name: 'detail', id }),
} satisfies Record<string, View | ((id: string) => View)>

function openCloud(first: View = view.session) {
  const { result, rerender, unmount } = renderHook((shown: View) => useCloudStore('alice', shown), {
    initialProps: first,
  })
  return {
    get now() {
      return result.current
    },
    show: (next: View) => rerender(next),
    run: <T,>(action: (cloud: Cloud) => T): T => {
      let value!: T
      act(() => {
        value = action(result.current)
      })
      return value
    },
    unmount,
  }
}
/** Opens the journal with the server's first snapshot already delivered. */
async function openJournal(store: Partial<Store> = {}, first?: View) {
  const cloud = openCloud(first)
  server.send(store)
  await settle()
  return cloud
}
async function answer(name: string, value?: unknown) {
  server.write(name).resolve(value)
  await settle()
}
async function refuse(name: string, code: string) {
  server.write(name).reject(failure(code))
  await settle()
}
const saved = () => readOfflineSessions('alice')
const notes = (cloud: Cloud) =>
  cloud.store.active?.puffs.flatMap(p => p.events.map(e => (e.kind === 'note' ? e.text : e.label)))

// --- Loading ------------------------------------------------------------

test('the journal is ready only after the server’s first complete snapshot', () => {
  const cloud = openCloud()
  assert.equal(cloud.now.ready, false)
  server.send({}, { incomplete: true, cached: true })
  assert.equal(cloud.now.ready, false)
  assert.equal(cloud.now.incomplete, true)

  server.send({ active: live() })
  assert.equal(cloud.now.ready, true)
  assert.equal(cloud.now.incomplete, false)
  assert.equal(cloud.now.store.active?.id, 'live')
})

test('each screen loads only the sessions it needs', async () => {
  const cloud = await openJournal()
  assert.equal(server.journal.scope, 'active')
  assert.equal(server.pages.size, 0)

  cloud.show(view.history)
  assert.equal(server.journal.scope, 'active')
  assert.equal(server.pages.size, 1, 'History loads pages instead of the whole journal')

  cloud.show(view.detail('old'))
  assert.deepEqual(server.journal.scope, { sessionId: 'old' })
  assert.equal(cloud.now.ready, false)
  server.send({ sessions: [finished('old')] })
  assert.equal(cloud.now.ready, true)

  cloud.show(view.statistics)
  assert.equal(server.journal.scope, 'all')
  server.send({ sessions: [finished('old')] })
  assert.equal(cloud.now.historyLoaded, true)
  assert.equal(server.pages.size, 0)

  cloud.show(view.session)
  assert.equal(server.journal.scope, 'all', 'a full journal is reused on every screen')
  assert.equal(cloud.now.ready, true)
})

test('a refused sync is explained, and Retry connects again', () => {
  const cloud = openCloud()
  const refused = server.journal
  act(() => refused.error(failure('permission-denied')))
  assert.equal(cloud.now.loadFailed, true)
  assert.equal(cloud.now.ready, false)
  assert.match(cloud.now.error, /server refused a sync request/)
  assert.equal(server.subscriptions.size, 0)

  cloud.run(c => c.retry())
  assert.notEqual(server.journal, refused)
  server.send({ active: live() })
  assert.equal(cloud.now.error, '')
  assert.equal(cloud.now.ready, true)
})

test('leaving the journal stops every subscription', async () => {
  goOffline()
  const cloud = await openJournal({}, view.history)
  cloud.run(c => c.actions.startSession(input))
  assert.ok(server.subscriptions.size > 1)
  cloud.unmount()
  assert.equal(server.subscriptions.size, 0)
  assert.equal(server.pages.size, 0)
})

test('damaged records are announced once, however many queries report them', async () => {
  const cloud = await openJournal({}, view.history)
  assert.equal(cloud.now.damaged, '')
  const page = { sessions: [], hasMore: false, cached: false, loading: false, damaged: ['a', 'b'] }
  act(() => [...server.pages][0].next(page))
  server.send({}, { damage: { sessions: ['a'], entries: 1 } })
  assert.match(cloud.now.damaged, /^2 sessions and 1 entry in your account have damaged data/)
  assert.equal(cloud.now.ready, true, 'the rest of the journal stays usable')
})

// --- Changes to the running session ------------------------------------

test('a note shows at once and stays pending until the server has it', async () => {
  const cloud = await openJournal({ active: live() })
  cloud.run(c => c.actions.addNote('ears feel warm'))
  assert.deepEqual(notes(cloud.now), ['ears feel warm'])
  assert.equal(cloud.now.pending, true)
  assert.equal(cloud.now.canSignOutWithPending, false)
  const leave = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(leave)
  assert.equal(leave.defaultPrevented, true, 'closing the tab asks first')

  await settle()
  const written = cloud.now.store
  await answer('addEvent')
  assert.equal(cloud.now.pending, true, 'the committed snapshot has not arrived')
  server.send(written)
  assert.equal(cloud.now.pending, false)
  const later = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(later)
  assert.equal(later.defaultPrevented, false)
})

test('a failed change is undone, and Retry reloads the whole journal to reconcile', async () => {
  const cloud = await openJournal({ active: live() })
  cloud.run(c => c.actions.anotherPuff())
  assert.equal(cloud.now.store.active?.puffs.length, 2)
  await settle()
  await refuse('another', 'resource-exhausted')
  assert.equal(cloud.now.store.active?.puffs.length, 1)
  assert.equal(cloud.now.pending, false)
  assert.match(cloud.now.error, /Sync was interrupted.*usage limit/)

  cloud.run(c => c.retry())
  assert.equal(cloud.now.error, '')
  assert.equal(server.journal.scope, 'all')
})

test('a pending edit keeps its session loaded until it settles', async () => {
  const old = finished('old')
  old.puffs = [old.puffs[0], { ...old.puffs[0], n: 2 }]
  const cloud = await openJournal({ sessions: [old] }, view.detail('old'))
  cloud.run(c => c.actions.removePuffs('old', [2]))
  const edited = cloud.now.store
  await settle()
  cloud.show(view.session)
  assert.deepEqual(server.journal.scope, { sessionId: 'old' })

  server.send(edited)
  await answer('removePuffs')
  assert.equal(server.journal.scope, 'active')
})

test('offline, notes are accepted but changes to puffs are refused', async () => {
  const cloud = await openJournal({ active: live(), sessions: [finished('old')] })
  goOffline()
  cloud.run(c => c.actions.anotherPuff())
  assert.match(cloud.now.error, /needs a connection/)
  assert.equal(cloud.now.store.active?.puffs.length, 1)
  assert.equal(
    cloud.run(c => c.actions.removePuffs('old', [1])),
    false,
  )
  cloud.run(c => c.actions.deleteSession('old'))
  assert.equal(cloud.now.store.sessions.length, 1)

  cloud.run(c => c.actions.addNote('no signal here'))
  assert.equal(cloud.now.error, '')
  assert.deepEqual(notes(cloud.now), ['no signal here'])
})

// --- Starting and finishing, with or without a connection ---------------

test('a session started offline survives a reload and syncs when the connection returns', async () => {
  const first = await openJournal()
  goOffline()
  assert.equal(
    first.run(c => c.actions.startSession(input)),
    true,
  )
  const id = first.now.store.active!.id
  assert.equal(first.now.offlinePending, true)
  assert.equal(first.now.canSignOutWithPending, true, 'it is stored on this device')
  assert.equal(saved().length, 1)
  assert.ok(!calls.includes('reconcileOfflineSession'))
  first.unmount()

  const cloud = openCloud()
  assert.equal(cloud.now.ready, true, 'the running session opens before the server answers')
  assert.equal(cloud.now.store.active?.id, id)
  server.send({}, { cached: true })
  assert.equal(cloud.now.store.active?.id, id, 'a server without the session does not hide it')

  await goOnline()
  const sync = server.write('reconcileOfflineSession')
  assert.equal((sync.args[0] as Session).id, id)
  assert.equal(sync.args[1], 'local')
  assert.equal(saved().length, 1, 'the local copy stays until the server confirms')
  sync.resolve('active')
  await settle()
  assert.equal(saved().length, 0)
  assert.equal(cloud.now.pending, false)
  assert.equal(cloud.now.store.active?.id, id, 'the session does not flicker away before the next snapshot')
})

test('a session started and finished offline is filed once and listed first in History', async () => {
  const cloud = await openJournal({}, view.history)
  act(() =>
    [...server.pages][0].next({ sessions: [finished('old')], hasMore: false, cached: false, loading: false } as never),
  )
  goOffline()
  cloud.run(c => c.actions.startSession(input))
  const id = cloud.run(c => c.actions.finishSession())!
  assert.equal(cloud.now.store.active, null)
  assert.deepEqual(
    cloud.now.historyPage.sessions.map(s => s.id),
    [id, 'old'],
  )

  await goOnline()
  const sync = server.write('reconcileOfflineSession')
  assert.equal(typeof (sync.args[0] as Session).endedAt, 'number')
  sync.resolve('finished')
  await settle()
  assert.equal(saved().length, 0)
  assert.equal(calls.filter(call => call === 'reconcileOfflineSession').length, 1)
  assert.equal(cloud.now.store.sessions[0].id, id)
})

for (const [result, message] of [
  ['filed', /Another device has an active session.*saved in History/],
  ['changed', /changed on another device/],
  ['deleted', /deleted on another device/],
] as const) {
  test(`an offline session that comes back as "${result}" tells the user`, async () => {
    const cloud = await openJournal()
    goOffline()
    cloud.run(c => c.actions.startSession(input))
    cloud.run(c => c.actions.finishSession())
    await goOnline()
    await answer('reconcileOfflineSession', result)
    assert.match(cloud.now.notice, message)
    assert.equal(saved().length, 0)
  })
}

test('a dropped connection retries by itself, and a lasting failure is shown without losing the session', async () => {
  const cloud = await openJournal()
  goOffline()
  cloud.run(c => c.actions.startSession(input))
  await goOnline()
  await refuse('reconcileOfflineSession', 'unavailable')
  assert.equal(cloud.now.error, '')
  await act(() => new Promise(resolve => setTimeout(resolve, 1100)))
  await refuse('reconcileOfflineSession', 'permission-denied')
  assert.match(cloud.now.error, /server refused a sync request/)
  assert.equal(saved().length, 1)

  cloud.run(c => c.retry())
  await settle()
  await answer('reconcileOfflineSession', 'active')
  assert.equal(cloud.now.error, '')
  assert.equal(saved().length, 0)
})

test('a session reopened without puffs can be finished again before the server answers', async () => {
  const emptied: Session = { ...finished('old'), lastPuff: 1, puffs: [] }
  const cloud = await openJournal({ sessions: [emptied] }, view.statistics)
  assert.equal(
    cloud.run(c => c.actions.resumeSession('old')),
    true,
  )
  assert.equal(
    cloud.run(c => c.actions.finishSession()),
    'old',
  )
  assert.equal(cloud.now.error, '')
  assert.deepEqual(
    saved().map(entry => entry.session.puffs.map(p => p.n)),
    [[2]],
  )
})

test('changes that need the server wait for the offline session to sync', async () => {
  const cloud = await openJournal()
  cloud.run(c => c.actions.startSession(input))
  await settle()
  cloud.run(c => c.actions.anotherPuff())
  assert.match(cloud.now.error, /Wait for your session to sync/)
  assert.equal(cloud.now.store.active?.puffs.length, 1)

  await answer('reconcileOfflineSession', 'active')
  cloud.run(c => c.actions.anotherPuff())
  assert.equal(cloud.now.store.active?.puffs.length, 2)
})

test('an unreadable saved session is reported and kept', async () => {
  const key = 'puff-buddy.offline-sessions.v1:alice:broken'
  localStorage.setItem(key, '{truncated')
  const cloud = await openJournal()
  assert.match(cloud.now.error, /could not read a saved offline session/)
  assert.equal(localStorage.getItem(key), '{truncated')
})

// --- Import, device copies and deletion ---------------------------------

test('an import blocks other changes until it finishes', async () => {
  const cloud = await openJournal({ active: live() })
  const data = { sessions: [finished('old')], active: null }
  const importing = cloud.run(c => c.actions.importData(data))
  assert.equal(cloud.now.busy, true)
  cloud.run(c => c.actions.addNote('too early'))
  assert.deepEqual(notes(cloud.now), [])

  const result = { added: 1, skipped: 0, closedActive: false }
  const write = server.write('importData')
  assert.deepEqual(write.args, [data, false])
  write.resolve(result)
  assert.deepEqual(await importing, result)
  await settle()
  assert.equal(cloud.now.busy, false)
})

test('an import is refused offline and while changes are pending', async () => {
  const cloud = await openJournal({ active: live() })
  const attempt = () =>
    assert.rejects(
      cloud.run(c => c.actions.importData({ sessions: [], active: null })),
      /Import did not finish/,
    )
  goOffline()
  await act(attempt)
  assert.match(cloud.now.error, /Connect to the internet/)
  cloud.run(c => c.actions.addNote('pending'))
  await goOnline()
  await act(attempt)
  assert.match(cloud.now.error, /Wait for pending changes/)
  assert.ok(!calls.includes('importData'))
})

test('uploading guest history removes the device copy only after it succeeds', async () => {
  localStorage.setItem('puff-tracker.v1', exportJSON({ version: 1, active: null, sessions: [finished('guest')] }))
  const cloud = await openJournal()
  const upload = () => {
    const [copy] = deviceCopies('alice')
    cloud.run(c => {
      void c.uploadDeviceCopy(copy)
    })
    return settle()
  }
  await upload()
  await refuse('importData', 'unavailable')
  assert.match(cloud.now.error, /connection is needed/)
  assert.deepEqual(
    deviceCopies('alice').map(copy => copy.kind),
    ['pending'],
  )

  await upload()
  await answer('importData', { added: 1, skipped: 0, closedActive: false })
  assert.equal(cloud.now.notice, 'Added 1 session to your account.')
  assert.equal(deviceCopies('alice').length, 0)
})

test('erasing account data reports whether the server finished', async () => {
  const cloud = await openJournal()
  const failed = cloud.run(c => c.eraseAccountData())
  await refuse('eraseAccountData', 'unavailable')
  assert.equal(await failed, false, 'the caller must not delete the login yet')
  const done = cloud.run(c => c.eraseAccountData())
  await answer('eraseAccountData')
  assert.equal(await done, true)
})
