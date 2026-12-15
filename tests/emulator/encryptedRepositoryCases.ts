import assert from 'node:assert/strict'
import { EventEmitter, on } from 'node:events'
import { test, type TestContext } from 'node:test'
import {
  collection,
  disableNetwork,
  doc,
  enableNetwork,
  getDocFromServer,
  getDocsFromCache,
  getDocsFromServer,
  query,
  waitForPendingWrites,
  where,
  type Firestore,
} from 'firebase/firestore'
import { closeSession, exportJSON, parseImport } from '../../src/dataio'
import type { Session } from '../../src/types'
import { deriveNoteKey, generateNoteSalt } from '../../src/cloud/noteCrypto'
import { enablePasswordEncryption } from '../../src/cloud/noteVault'
import { SessionRepository, type CloudSnapshot, type JournalScope } from '../../src/cloud/repository'

const session = (id: string): Session => ({
  id,
  date: '2026-12-01',
  strain: { name: 'Test', type: 'hybrid' },
  grams: 1,
  startedAt: 1000,
  puffs: [{ n: 1, startedAt: 1000, events: [] }],
})
const note = (id: string) => ({ id, kind: 'note' as const, at: 1100, groupId: 'entry', text: 'Private text ' + id })
const mood = { id: 'mood', kind: 'mood' as const, at: 1200, groupId: 'entry', emoji: '🙂', label: 'Happy' }

function watch(t: TestContext, repo: SessionRepository, scope: JournalScope) {
  const changes = new EventEmitter()
  const stream = on(changes, 'update', { signal: t.signal })
  const stop = repo.subscribe(
    s => changes.emit('update', s),
    e => changes.emit('error', e),
    scope,
  )
  t.after(async () => {
    stop()
    await stream.return?.()
  })
  return async (matches: (snapshot: CloudSnapshot) => boolean) => {
    for (;;) {
      const { value } = await stream.next()
      const [snapshot] = value as [CloudSnapshot]
      if (matches(snapshot)) return snapshot
    }
  }
}

export function registerEncryptedRepositoryCases(clients: () => { dbA: Firestore; dbB: Firestore }) {
  async function encryptedClients() {
    const { dbA, dbB } = clients()
    const password = 'a test journal passphrase'
    const salt = generateNoteSalt()
    const key = await deriveNoteKey('alice', password, salt)
    await enablePasswordEncryption(dbA, 'alice', key, salt)
    const policy = await getDocFromServer(doc(dbB, 'users/alice/security/notes'))
    assert.deepEqual(policy.data(), { version: 2, keyId: key.keyId, salt, status: 'ready' })
    const restored = await deriveNoteKey('alice', password, policy.get('salt'))
    return {
      dbA,
      dbB,
      key,
      salt,
      a: new SessionRepository(dbA, 'alice', key),
      b: new SessionRepository(dbB, 'alice', restored),
    }
  }

  test('enabled repositories encrypt imported and live notes, and expose plaintext to every journal view and export', async t => {
    const { a, b, dbB, key } = await encryptedClients()
    const live = session('live/🌱')
    const archive = closeSession(session('archive'))
    live.puffs[0].events.push(note('imported'), mood)
    archive.puffs[0].events.push(note('archived'))
    await a.importData({ active: live, sessions: [archive] }, true)
    await b.addEvent(live.id, 1, note('live'))
    await a.importData({ active: live, sessions: [archive] }, true)
    const divergent = closeSession({ ...live, puffs: [{ n: 1, startedAt: 2000, events: [note('recovered')] }] })
    await b.importData({ active: null, sessions: [divergent] }, false)
    const raw = await getDocsFromServer(collection(dbB, 'users/alice/events'))
    assert.equal(raw.size, 5)
    for (const row of raw.docs) {
      const e = row.get('event')
      if (e.kind === 'mood') assert.deepEqual(e, mood)
      else {
        assert.deepEqual(Object.keys(e).sort(), ['at', 'groupId', 'id', 'kind', 'sealed'])
        assert.equal(e.sealed.keyId, key.keyId)
        assert.equal(JSON.stringify(row.data()).includes('Private text'), false)
      }
    }
    const store = await b.read()
    assert.deepEqual(store.active?.puffs[0].events, [note('imported'), note('live'), mood])
    assert.deepEqual(store.sessions.find(s => s.id.startsWith('recovered-'))?.puffs[0].events, [note('recovered')])
    assert.deepEqual(store.sessions.find(s => s.id === archive.id)?.puffs[0].events, archive.puffs[0].events)
    assert.deepEqual(parseImport(exportJSON(store)), { active: store.active, sessions: store.sessions })
    for (const scope of ['all', 'active', { sessionId: archive.id }] as const) {
      const receive = watch(t, b, scope)
      const snapshot = await receive(s => !s.cached && !s.pending && !s.incomplete)
      assert.deepEqual(snapshot.store.active, store.active)
      const expected = scope === 'all' ? store.sessions : scope === 'active' ? [] : [archive]
      assert.deepEqual(snapshot.store.sessions, expected)
    }
  })

  test('a different password cannot open notes across full, active and detail scopes', async t => {
    const { a, dbB, salt } = await encryptedClients()
    await a.start(session('active'))
    await a.addEvent('active', 1, note('locked'))
    const wrong = await deriveNoteKey('alice', 'a different test password', salt)
    for (const key of [undefined, wrong]) {
      const reader = new SessionRepository(dbB, 'alice', key)
      await assert.rejects(reader.read(), /password|encrypted note/i)
      for (const scope of ['all', 'active', { sessionId: 'active' }] as const) {
        const receive = watch(t, reader, scope)
        await assert.rejects(
          receive(snapshot => !snapshot.cached && !snapshot.incomplete),
          /password|encrypted note/i,
        )
      }
    }
  })

  test('offline reconciliation includes a note still being encrypted before checking the finish time', async t => {
    const { a, b, dbB } = await encryptedClients()
    const local = session('finishing')
    await a.start(local)
    const delay = Promise.withResolvers<void>()
    const encrypt = crypto.subtle.encrypt.bind(crypto.subtle)
    t.mock.method(crypto.subtle, 'encrypt', async (...args: Parameters<typeof encrypt>) => {
      await delay.promise
      return encrypt(...args)
    })
    const adding = b.addEvent(local.id, 1, { ...note('late'), at: 2250 })
    const finishing = b.reconcileOfflineSession({ ...local, endedAt: 2000 }, 'cloud')
    try {
      // The SDK can already answer server queries while WebCrypto is busy.
      // A finish that waits only for SDK writes would see this same empty query.
      await waitForPendingWrites(dbB)
      const before = await getDocsFromServer(
        query(collection(dbB, 'users/alice/events'), where('sessionId', '==', local.id)),
      )
      assert.equal(before.empty, true)
    } finally {
      delay.resolve()
    }
    await adding
    assert.equal(await finishing, 'changed')
    assert.equal((await a.read()).active?.id, local.id)
  })

  test('offline keyed edits preserve write order and the active subscription delivers the retiring session', async t => {
    const { a, b, dbB } = await encryptedClients()
    await a.start(session('offline'))
    const receive = watch(t, b, 'active')
    await receive(s => !s.cached && s.store.active?.id === 'offline')
    await disableNetwork(dbB)
    let writes: Promise<void[]>
    try {
      writes = Promise.all([
        b.addEvent('offline', 1, note('remove')),
        b.removeEvent('offline', 1, 'remove'),
        b.addEvent('offline', 1, note('keep')),
      ])
      await receive(
        s =>
          s.cached &&
          s.pending &&
          s.store.active?.puffs[0].events.length === 1 &&
          s.store.active.puffs[0].events[0].id === 'keep',
      )
      const rows = await getDocsFromCache(collection(dbB, 'users/alice/events'))
      assert.equal(rows.docs.find(d => d.get('event.id') === 'keep')?.get('event.text'), undefined)
      assert.ok(rows.docs.find(d => d.get('event.id') === 'keep')?.get('event.sealed.data'))
    } finally {
      await enableNetwork(dbB)
    }
    await writes
    await receive(s => !s.cached && !s.pending && s.store.active?.puffs[0].events[0]?.id === 'keep')
    await a.finish('offline', 1, 2000)
    const finished = await receive(s => s.store.active === null && s.store.sessions[0]?.id === 'offline')
    assert.deepEqual(finished.store.sessions[0].puffs[0].events, [note('keep')])
  })
}
