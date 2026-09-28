import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { initializeTestEnvironment, assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { collection, disableNetwork, doc, enableNetwork, getDocs, setDoc, type Firestore } from 'firebase/firestore'
import { SessionRepository } from '../src/cloud/repository'
import { migrateDevice } from '../src/cloud/migration'
import { recordId } from '../src/cloud/model'
import type { Session } from '../src/types'
import { closeSession, exportJSON, parseImport } from '../src/dataio'
import { deviceCopies } from '../src/cloud/deviceRecovery'
import { OptimisticQueue } from '../src/cloud/optimisticQueue'
import { optimisticActions } from '../src/cloud/optimisticActions'

let env: RulesTestEnvironment
let a: SessionRepository, b: SessionRepository, dbA: Firestore, dbB: Firestore
const session = (id = 'session-a'): Session => ({
  id, date: '2026-09-12', strain: { name: 'Test strain', type: 'hybrid' }, grams: 0.5,
  startedAt: 1000, puffs: [{ n: 1, startedAt: 1000, events: [] }],
})
const note = (id: string) => ({ id, at: 1100, kind: 'note' as const, text: id })

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-puff-tracker',
    firestore: { rules: await readFile('firestore.rules', 'utf8'), host: '127.0.0.1', port: 8080 },
  })
})
beforeEach(async () => {
  await env.clearFirestore()
  dbA = env.authenticatedContext('alice').firestore() as unknown as Firestore
  dbB = env.authenticatedContext('alice').firestore() as unknown as Firestore
  a = new SessionRepository(dbA, 'alice'); b = new SessionRepository(dbB, 'alice')
})
after(async () => { await env?.cleanup() })

test('optimistic puff, note and finish queue drains through real Firestore snapshots', async () => {
  await a.start(session())
  const initial = await a.read()
  let done = () => {}, fail = (_error: unknown) => {}
  const drained = new Promise<void>((resolve, reject) => { done = resolve; fail = reject })
  let submitted = false
  const queue = new OptimisticQueue(initial, (_store, pending) => {
    if (submitted && !pending) done()
  }, fail)
  const stop = a.subscribe(snapshot => queue.receive(snapshot.store), fail)
  try {
    const actions = optimisticActions(a, queue, () => true)
    actions.anotherPuff()
    actions.anotherPuff()
    actions.addNote('On the third puff')
    actions.finishSession()
    submitted = true
    assert.equal(queue.store.active, null)
    assert.equal(queue.store.sessions[0].puffs.length, 3)
    await drained
    const synced = await b.read()
    assert.equal(synced.active, null)
    assert.equal(synced.sessions[0].puffs.length, 3)
    assert.equal(synced.sessions[0].puffs[2].events[0].kind, 'note')
  } finally { stop() }
})

test('two devices retain simultaneous moods and notes, including live updates', async () => {
  await a.start(session())
  let stop = () => {}
  const seen = new Promise<void>((resolve, reject) => {
    stop = b.subscribe(snapshot => {
      if (snapshot.store.active?.puffs[0].events.length === 2 && !snapshot.pending) resolve()
    }, reject)
  })
  try {
    await Promise.all([
      a.addEvent('session-a', 1, note('phone')),
      b.addEvent('session-a', 1, { id: 'computer', at: 1200, kind: 'mood', emoji: '🙂', label: 'Happy' }),
    ])
    await seen
    const store = await b.read()
    assert.deepEqual(store.active?.puffs[0].events.map(e => e.id), ['phone', 'computer'])
  } finally { stop() }
})

test('only one concurrent start succeeds and the loser cannot replace it', async () => {
  const results = await Promise.allSettled([a.start(session('phone')), b.start(session('computer'))])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const left = await a.read(), right = await b.read()
  assert.equal(left.active?.id, right.active?.id)
  assert.ok(left.active)
})

test('next-puff updates never temporarily remove the active session from live subscribers', async () => {
  await a.start(session())
  let loaded = false, lostActive = false, stop = () => {}, initial = () => {}
  const first = new Promise<void>(resolve => { initial = resolve })
  const advanced = new Promise<void>((resolve, reject) => {
    stop = b.subscribe(snapshot => {
      if (loaded && !snapshot.store.active) lostActive = true
      if (snapshot.store.active?.puffs.length === 1) { loaded = true; initial() }
      if (snapshot.store.active?.puffs.length === 2) resolve()
    }, reject)
  })
  try {
    await first
    await a.another('session-a', 1, 2000)
    await advanced
    assert.equal(lostActive, false)
  } finally { stop() }
})

test('simultaneous next-puff clicks advance once; stale finish cannot close a new puff', async () => {
  await a.start(session())
  const results = await Promise.allSettled([a.another('session-a', 1, 2000), b.another('session-a', 1, 2100)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal((await a.read()).active?.puffs.length, 2)
  await assert.rejects(b.finish('session-a', 1, 2200), /next puff/)
  await a.finish('session-a', 2, 3000)
  const store = await b.read()
  assert.equal(store.active, null)
  assert.equal(store.sessions[0].endedAt, 3000)
  await b.resume('session-a')
  await assert.rejects(a.removeSession('session-a'), /active/)
  assert.equal((await a.read()).active?.puffs[1].endedAt, undefined)
})

test('offline note survives reconnect after another device ends the session', async () => {
  await a.start(session())
  await b.read()
  await disableNetwork(dbB)
  const queued = b.addEvent('session-a', 1, note('offline'))
  try {
    await a.finish('session-a', 1, 2000)
  } finally { await enableNetwork(dbB) }
  await queued
  const store = await a.read()
  assert.equal(store.active, null)
  assert.equal(store.sessions[0].puffs[0].events[0].id, 'offline')
})

test('an adjusted end time syncs to the session and final puff without changing earlier activity', async () => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('first'))
  await a.another('session-a', 1, 2000)
  await a.addEvent('session-a', 2, { ...note('last'), at: 2500 })
  await a.finish('session-a', 2, 3000)
  const saved = (await b.read()).sessions[0]
  assert.equal(saved.endedAt, 3000)
  assert.equal(saved.puffs[1].endedAt, 3000)
  assert.equal(saved.puffs[0].endedAt, 2000)
  assert.equal(saved.puffs[1].events[0].at, 2500)
  assert.equal(saved.startedAt, 1000)
})

test('invalid adjusted end times leave the shared session active', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  for (const end of [NaN, Infinity, 1999, Date.now() + 60_000]) {
    await assert.rejects(a.finish('session-a', 2, end), /end/)
    assert.equal((await b.read()).active?.puffs[1].endedAt, undefined)
  }
})

test('editing removes chosen puffs without moving notes or restoring them from a stale backup', async () => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('keep-first'))
  await a.another('session-a', 1, 2000)
  await a.addEvent('session-a', 2, note('remove-middle'))
  await a.another('session-a', 2, 3000)
  await a.addEvent('session-a', 3, note('keep-last'))
  await a.finish('session-a', 3, 4000)
  const backup = await a.read()
  await b.removePuffs('session-a', [2])
  await a.importData(backup, false)
  await a.addEvent('session-a', 2, note('late-offline-note'))
  const edited = (await b.read()).sessions[0]
  assert.deepEqual(edited.puffs.map(p => p.n), [1, 3])
  assert.deepEqual(edited.puffs.flatMap(p => p.events.map(e => e.id)), ['keep-first', 'keep-last'])
  assert.equal(edited.endedAt, 4000)
  await b.resume('session-a')
  await a.another('session-a', 3, 5000)
  await a.finish('session-a', 4, 6000)
  assert.deepEqual((await a.read()).sessions[0].puffs.map(p => p.n), [1, 3, 4])
})

test('discarding an earlier live puff preserves the running puff and its notes on both devices', async () => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('first'))
  await a.another('session-a', 1, 2000)
  await a.addEvent('session-a', 2, note('discard-middle'))
  await a.another('session-a', 2, 3000)
  await a.addEvent('session-a', 3, note('current'))
  const original = (await a.read()).active!
  await b.discardPuff('session-a', 2)
  const updated = (await a.read()).active!
  assert.deepEqual(updated.puffs, [original.puffs[0], original.puffs[2]])
  assert.equal(updated.startedAt, original.startedAt)
  assert.equal(updated.endedAt, undefined)
  assert.deepEqual(await a.read(), await b.read())
})

test('discarding the active puff reopens the previous one and never restores discarded notes or identities', async () => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('keep'))
  await a.another('session-a', 1, 2000)
  await a.addEvent('session-a', 2, note('discard'))
  const backup = await a.read()
  let stop = () => {}, initial = () => {}, loaded = false, lostActive = false
  const first = new Promise<void>(resolve => { initial = resolve })
  const resumed = new Promise<void>((resolve, reject) => {
    stop = b.subscribe(snapshot => {
      if (loaded && !snapshot.store.active) lostActive = true
      if (snapshot.store.active?.puffs.length === 2) { loaded = true; initial() }
      if (loaded && snapshot.store.active?.puffs.length === 1 && snapshot.store.active.puffs[0].endedAt === undefined) resolve()
    }, reject)
  })
  try {
    await first
    await a.discardPuff('session-a', 2)
    await resumed
    assert.equal(lostActive, false)
  } finally { stop() }
  await b.importData(backup, true)
  await b.addEvent('session-a', 2, note('late-offline-note'))
  const active = (await a.read()).active!
  const kept = backup.active!.puffs[0]
  assert.deepEqual(active.puffs, [{ n: kept.n, startedAt: kept.startedAt, events: kept.events }])
  await b.addEvent('session-a', 1, note('continued'))
  await a.another('session-a', 1, 3000)
  const next = (await b.read()).active!
  assert.deepEqual(next.puffs.map(p => p.n), [1, 3])
  assert.deepEqual(next.puffs[1].events, [])
  assert.deepEqual(next.puffs[0].events.map(e => e.id), ['continued', 'keep'])
})

test('concurrent discards remove only the chosen puff and protect the final puff', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  const results = await Promise.allSettled([a.discardPuff('session-a', 2), b.discardPuff('session-a', 2)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  await assert.rejects(b.discardPuff('session-a', 1), /at least one puff/)
  await assert.rejects(a.removeSession('session-a'), /active/)
  assert.deepEqual((await a.read()).active?.puffs.map(p => p.n), [1])
  await a.finish('session-a', 1, 3000)
  await assert.rejects(b.discardPuff('session-a', 1), /session changed/)
  assert.deepEqual((await a.read()).sessions[0].puffs.map(p => p.n), [1])
})

test('a new puff started on another device is preserved when discarding the previously selected puff', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  await Promise.all([a.discardPuff('session-a', 1), b.another('session-a', 2, 3000)])
  const active = (await b.read()).active!
  assert.deepEqual(active.puffs.map(p => p.n), [2, 3])
  assert.equal(active.puffs[0].endedAt, 3000)
  assert.equal(active.puffs[1].endedAt, undefined)
})

test('migrating a live backup after discarding its current puff keeps the previous puff open and skips discarded numbers', async () => {
  const local = { ...session(), lastPuff: 3 }
  local.puffs[0].events.push(note('retained'))
  await a.importData(parseImport(exportJSON({ version: 1, sessions: [], active: local })), true)
  assert.deepEqual((await b.read()).active, local)
  await b.another('session-a', 1, 2000)
  assert.deepEqual((await a.read()).active?.puffs.map(p => p.n), [1, 4])
})

test('concurrent puff deletions merge; removing the last puff does not reuse its identity', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  await a.another('session-a', 2, 3000)
  await a.finish('session-a', 3, 4000)
  await Promise.all([a.removePuffs('session-a', [2]), b.removePuffs('session-a', [3])])
  assert.deepEqual((await a.read()).sessions[0].puffs.map(p => p.n), [1])
  await b.resume('session-a')
  assert.equal((await a.read()).active?.puffs[0].endedAt, undefined)
  await a.another('session-a', 1, 5000)
  await b.addEvent('session-a', 3, note('stale-last-puff'))
  const active = (await a.read()).active!
  assert.deepEqual(active.puffs.map(p => p.n), [1, 4])
  assert.deepEqual(active.puffs.flatMap(p => p.events), [])
  await assert.rejects(b.removePuffs('session-a', [1]), /active/)
  await a.finish('session-a', 4, 6000)
})

test('an empty edited session survives backup import and resumes with a new puff', async () => {
  await a.start(session())
  await a.finish('session-a', 1, 2000)
  await a.removePuffs('session-a', [1])
  const edited = await a.read()
  assert.deepEqual(edited.sessions[0].puffs, [])
  const backup = parseImport(exportJSON(edited))
  backup.sessions[0].id = 'empty-copy'
  await b.importData(backup, false)
  assert.deepEqual((await a.read()).sessions.find(s => s.id === 'empty-copy')?.puffs, [])
  await b.resume('session-a')
  assert.deepEqual((await a.read()).active?.puffs.map(p => p.n), [2])
  await assert.rejects(a.resume('empty-copy'), /active/)
  await a.finish('session-a', 2, Date.now())
  await a.resume('empty-copy')
  assert.equal((await b.read()).active?.puffs[0].n, 2)
})

test('edited backups retain nonconsecutive puff numbers on another account', async () => {
  const original = session('edited-copy')
  original.puffs[0].endedAt = 2000
  original.puffs.push({ n: 3, startedAt: 3000, endedAt: 4000, events: [note('third-puff')] })
  original.endedAt = 4000
  const backup = parseImport(exportJSON({ version: 1, sessions: [original], active: null }))
  await a.importData(backup, false)
  assert.deepEqual((await a.read()).sessions[0], original)
  await a.resume(original.id)
  await b.another(original.id, 3, 5000)
  assert.deepEqual((await b.read()).active?.puffs.map(p => p.n), [1, 3, 4])
})

test('migration preserves active session, merges missing events, and is repeatable', async () => {
  const local = session('legacy/with slash')
  local.puffs[0].events.push(note('local'))
  await a.importData({ sessions: [], active: local }, true)
  await b.addEvent(local.id, 1, note('remote'))
  await a.importData({ sessions: [], active: local }, true)
  const store = await b.read()
  assert.equal(store.active?.id, local.id)
  assert.equal(store.active?.puffs[0].events.length, 2)
  assert.equal(store.sessions.length, 0)
})

test('a second device active session goes to history without replacing account active', async () => {
  await a.start(session('account'))
  const result = await b.importData({ sessions: [], active: session('device') }, true)
  const store = await a.read()
  assert.equal(result.closedActive, true)
  assert.equal(store.active?.id, 'account')
  assert.equal(store.sessions[0].id, 'device')
  assert.equal(store.sessions[0].endedAt, 1000)
})

test('deleted events and sessions cannot be restored by stale migration', async () => {
  const local = session()
  local.puffs[0].events.push(note('deleted-note'))
  await a.importData({ sessions: [], active: local }, true)
  await b.removeEvent(local.id, 1, 'deleted-note')
  await a.importData({ sessions: [], active: local }, true)
  assert.equal((await a.read()).active?.puffs[0].events.length, 0)
  await b.finish(local.id, 1, 2000)
  await b.removeSession(local.id)
  await a.importData({ sessions: [], active: local }, true)
  assert.deepEqual(await a.read(), { version: 1, active: null, sessions: [] })
})

test('partial migration retries fill missing records without reopening a finished session', async () => {
  const local = session()
  local.puffs[0].events.push(note('local'))
  await setDoc(doc(dbA, 'users/alice/sessions', recordId(local.id)), {
    id: local.id, date: local.date, strain: local.strain, grams: local.grams,
    startedAt: local.startedAt, endedAt: 4000, lastPuff: 1, deleted: false,
  })
  await a.importData({ sessions: [], active: local }, true)
  const store = await a.read()
  assert.equal(store.active, null)
  assert.equal(store.sessions[0].endedAt, 4000)
  assert.equal(store.sessions[0].puffs[0].events[0].id, 'local')
})

test('diverging device puff timelines are preserved as a separate history entry', async () => {
  await a.start(session())
  const local = session()
  local.puffs[0].endedAt = 2000
  local.puffs.push({ n: 2, startedAt: 2000, events: [note('from-another-device')] })
  await a.importData({ sessions: [], active: local }, true)
  await a.importData({ sessions: [], active: local }, true)
  const store = await b.read()
  assert.equal(store.active?.puffs.length, 1)
  assert.equal(store.sessions.length, 1)
  assert.equal(store.sessions[0].puffs[1].events[0].id, 'from-another-device')
})

test('device data is retained on failed migration and cannot migrate to a different account', async () => {
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } })
  const original = JSON.stringify({ version: 1, sessions: [], active: session() })
  storage.set('puff-tracker.v1', original)
  const failing = { importData: async () => { throw new Error('network failure') } } as unknown as SessionRepository
  await assert.rejects(migrateDevice(failing, 'alice'), /network failure/)
  assert.equal(storage.get('puff-tracker.v1'), original)
  assert.equal(await migrateDevice(failing, 'bob'), '')
  assert.equal(storage.get('puff-tracker.v1'), original)
  await migrateDevice(a, 'alice')
  assert.equal(storage.has('puff-tracker.v1'), false)
  assert.equal(storage.get('puff-tracker.v1.backup.alice'), original)
  assert.equal((await a.read()).active?.id, 'session-a')
})

test('security rules isolate every collection and deny signed-out access', async () => {
  await a.start(session())
  const bob = env.authenticatedContext('bob').firestore() as unknown as Firestore
  const guest = env.unauthenticatedContext().firestore() as unknown as Firestore
  for (const name of ['sessions', 'puffs', 'events', 'state']) {
    for (const attacker of [bob, guest]) {
      await assertFails(getDocs(collection(attacker, 'users/alice', name)))
      await assertFails(setDoc(doc(attacker, 'users/alice', name, 'attack'), { sessionId: null }))
    }
  }
  assert.deepEqual(await new SessionRepository(bob, 'bob').read(), { version: 1, active: null, sessions: [] })
  await assertFails(setDoc(doc(dbA, 'unexpected/path'), { hello: 'world' }))
  await assertFails(setDoc(doc(dbA, 'users/alice/events/bad'), { event: 'malformed' }))
})

test('the old production rules reproduce the phone failure; updating rules and retrying recovers both sessions', async () => {
  const currentRules = await readFile('firestore.rules', 'utf8')
  // The rules observed in production before the September 12 repair.
  const oldRules = currentRules.replace(", 'puffNumbers'", '')
    .replace('request.resource.data.lastPuff >= 0', 'request.resource.data.lastPuff > 0')
    .replace(/^.*&& \(!\('puffNumbers'.*\r?\n/m, '')
  assert.notEqual(oldRules, currentRules)
  const projectId = 'demo-puff-tracker-phone-recovery'
  let oldEnv = await initializeTestEnvironment({ projectId, firestore: { rules: oldRules, host: '127.0.0.1', port: 8080 } })
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    get length() { return storage.size },
    key: (i: number) => [...storage.keys()][i] ?? null,
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  } })
  const sessions = ['phone-one', 'phone-two'].map(id => {
    const s = session(id)
    s.puffs[0].events.push(note(id + '-note'))
    return closeSession(s)
  })
  const original = JSON.stringify({ version: 1, active: null, sessions })
  storage.set('puff-tracker.v1', original)
  try {
    await oldEnv.clearFirestore()
    const denied = new SessionRepository(oldEnv.authenticatedContext('alice').firestore() as unknown as Firestore, 'alice')
    await assert.rejects(migrateDevice(denied, 'alice'), (e: { code?: string }) => e.code === 'permission-denied')
    assert.equal(storage.get('puff-tracker.v1'), original)
    assert.equal(deviceCopies('alice')[0].data?.sessions.length, 2)
    assert.equal((await denied.read()).sessions.length, 0)
    await oldEnv.cleanup()
    oldEnv = await initializeTestEnvironment({ projectId, firestore: { rules: currentRules, host: '127.0.0.1', port: 8080 } })
    const repaired = new SessionRepository(oldEnv.authenticatedContext('alice').firestore() as unknown as Firestore, 'alice')
    await migrateDevice(repaired, 'alice')
    await migrateDevice(repaired, 'alice')
    assert.deepEqual((await repaired.read()).sessions, sessions)
    assert.equal(storage.has('puff-tracker.v1'), false)
    assert.equal(storage.get('puff-tracker.v1.backup.alice'), original)
  } finally { await oldEnv.cleanup() }
})
