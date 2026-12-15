import assert from 'node:assert/strict'
import { after, before, beforeEach, test, type TestContext } from 'node:test'
import { EventEmitter, on } from 'node:events'
import { channel } from 'node:diagnostics_channel'
import { readFile } from 'node:fs/promises'
import type { ClientHttp2Stream, IncomingHttpHeaders } from 'node:http2'
import { initializeTestEnvironment, assertFails, type RulesTestEnvironment } from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  disableNetwork,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  getDocsFromCache,
  onSnapshot,
  setDoc,
  writeBatch,
  type Firestore,
  type QuerySnapshot,
} from 'firebase/firestore'
import { SessionRepository, type CloudSnapshot, type HistoryPage } from '../../src/cloud/repository'
import { migrateDevice } from '../../src/cloud/migration'
import { recordId } from '../../src/cloud/model'
import type { Session, Store } from '../../src/types'
import { closeSession, exportJSON, parseImport } from '../../src/dataio'
import { deviceCopies } from '../../src/cloud/deviceRecovery'
import { OptimisticQueue } from '../../src/cloud/optimisticQueue'
import { optimisticActions } from '../../src/cloud/optimisticActions'
import { enablePasswordEncryption, migrateEncryptedNotes, parseNotePolicy } from '../../src/cloud/noteVault'
import { decryptNote, deriveNoteKey, encryptNote, generateNoteSalt } from '../../src/cloud/noteCrypto'
import { registerEncryptedRepositoryCases } from './encryptedRepositoryCases'
import { registerDecryptionCases } from './decryptionCases'

let env: RulesTestEnvironment
let a: SessionRepository, b: SessionRepository, dbA: Firestore, dbB: Firestore
const emulator = process.env.FIRESTORE_EMULATOR_HOST ? {} : { host: '127.0.0.1', port: 8080 }
const session = (id = 'session-a'): Session => ({
  id,
  date: '2026-09-12',
  strain: { name: 'Test strain', type: 'hybrid' },
  grams: 0.5,
  startedAt: 1000,
  puffs: [{ n: 1, startedAt: 1000, events: [] }],
})
const note = (id: string) => ({ id, at: 1100, kind: 'note' as const, text: id })
const testPassword = 'Autumn window meadow 27!'
async function passwordSetup(password = testPassword) {
  const salt = generateNoteSalt()
  return { salt, key: await deriveNoteKey('alice', password, salt) }
}
const authenticated = (uid: string, ageSeconds = 0) =>
  env
    .authenticatedContext(uid, {
      auth_time: Math.floor(Date.now() / 1000) - ageSeconds,
      firebase: { sign_in_provider: 'google.com' },
    })
    .firestore() as unknown as Firestore

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-puff-buddy',
    firestore: { rules: await readFile('firestore.rules', 'utf8'), ...emulator },
  })
})
beforeEach(async () => {
  await env.clearFirestore()
  dbA = authenticated('alice')
  dbB = authenticated('alice')
  a = new SessionRepository(dbA, 'alice')
  b = new SessionRepository(dbB, 'alice')
})
after(async () => {
  await env?.cleanup()
})
registerEncryptedRepositoryCases(() => ({ dbA, dbB }))
registerDecryptionCases(() => ({ dbA, dbB }))

test('first-time setup finishes while its policy listener lags behind registration', async t => {
  const { key, salt } = await passwordSetup()
  const marker = doc(dbA, 'users/alice/security/notes')
  const original = note('before-encryption')
  await b.start(session())
  await b.addEvent('session-a', 1, original)
  // Delay only the Firestore Listen stream. Transactions still see committed data.
  let watch: ClientHttp2Stream | undefined
  const streams = channel('http2.client.stream.created')
  const captureWatch = (message: unknown) => {
    const { stream, headers } = message as { stream: ClientHttp2Stream; headers: IncomingHttpHeaders }
    if (headers[':path'] === '/google.firestore.v1.Firestore/Listen') watch = stream
  }
  streams.subscribe(captureWatch)
  t.after(() => streams.unsubscribe(captureWatch))
  await new Promise<void>((resolve, reject) => {
    const stop = onSnapshot(
      marker,
      { includeMetadataChanges: true },
      snapshot => {
        if (!snapshot.metadata.fromCache && !snapshot.exists()) resolve()
      },
      reject,
    )
    t.after(stop)
  })
  assert.ok(watch, 'the policy listener opened its stream')
  const updates = watch
  updates.pause()
  t.after(() => {
    updates.resume()
  })
  await enablePasswordEncryption(dbA, 'alice', key, salt, async () => {
    const release = setTimeout(() => updates.resume(), 500)
    t.after(() => clearTimeout(release))
  })
  assert.deepEqual((await getDoc(doc(dbB, marker.path))).data(), {
    version: 2,
    keyId: key.keyId,
    salt,
    status: 'ready',
  })
  const event = (await getDoc(doc(dbB, 'users/alice/events', recordId('session-a', 1, original.id)))).get('event')
  assert.equal('text' in event, false)
  assert.deepEqual(await decryptNote(key, 'alice', 'session-a', 1, event), original)
})

test('only the owner can enable encryption and an active policy keeps its original key', async () => {
  const marker = doc(dbA, 'users/alice/security/notes')
  const { key, salt } = await passwordSetup()
  const policy = { version: 2, keyId: key.keyId, salt, status: 'migrating' }
  const bob = authenticated('bob')
  const guest = env.unauthenticatedContext().firestore() as unknown as Firestore
  for (const other of [bob, guest]) {
    const ref = doc(other, marker.path)
    await assertFails(getDoc(ref))
    await assertFails(setDoc(ref, policy))
    await assertFails(deleteDoc(ref))
  }
  for (const data of [
    { ...policy, extra: true },
    { ...policy, status: 'ready' },
    { ...policy, version: 1 },
    { ...policy, keyId: 'invalid' },
    { ...policy, salt: 'A'.repeat(22) },
    { ...policy, salt: 'A'.repeat(21) + 'B==' },
    { version: 2, status: 'migrating', keyId: key.keyId },
    { ...policy, password: testPassword },
  ]) {
    await assertFails(setDoc(marker, data))
    if (data.status !== 'ready') assert.throws(() => parseNotePolicy(data), /unfamiliar/i)
  }
  await setDoc(marker, policy)
  await assertFails(deleteDoc(marker))
  const wrong = await deriveNoteKey('alice', 'Incorrect window meadow 30!', salt)
  await assertFails(setDoc(marker, { ...policy, keyId: wrong.keyId }))
  const otherSalt = generateNoteSalt()
  await assertFails(setDoc(marker, { ...policy, salt: otherSalt }))
  await assert.rejects(enablePasswordEncryption(dbB, 'alice', wrong, salt), /password/i)
  await assert.rejects(enablePasswordEncryption(dbB, 'alice', key, otherSalt), /changed/i)
  await assert.rejects(migrateEncryptedNotes(dbB, 'alice', wrong), /password/i)
  await enablePasswordEncryption(dbB, 'alice', key, salt)
  assert.deepEqual((await getDoc(marker)).data(), { ...policy, status: 'ready' })
  await assertFails(setDoc(marker, policy))
  await assertFails(deleteDoc(marker))
  await a.eraseAccountData()
  assert.equal((await getDoc(marker)).exists(), false)
  await assertFails(setDoc(marker, policy))
})

test('turning off encryption requires a recent Google sign-in and preserves the migration sequence', async () => {
  const marker = doc(dbA, 'users/alice/security/notes')
  const { key, salt } = await passwordSetup()
  const enrolling = { version: 2, status: 'migrating', keyId: key.keyId, salt }
  const ready = { ...enrolling, status: 'ready' }
  const decrypting = { ...enrolling, status: 'decrypting' }
  const off = { version: 2, status: 'off', keyId: key.keyId }
  await assertFails(setDoc(marker, off))
  await assertFails(setDoc(marker, decrypting))
  await setDoc(marker, enrolling)
  await assertFails(setDoc(marker, decrypting))
  await setDoc(marker, ready)
  const stale = doc(authenticated('alice', 600), marker.path)
  const otherProvider = env
    .authenticatedContext('alice', {
      auth_time: Math.floor(Date.now() / 1000),
      firebase: { sign_in_provider: 'password' },
    })
    .firestore() as unknown as Firestore
  for (const ref of [stale, doc(otherProvider, marker.path), doc(authenticated('bob'), marker.path)]) {
    await assertFails(setDoc(ref, decrypting))
  }
  await assertFails(setDoc(marker, off))
  await assertFails(setDoc(marker, { ...decrypting, keyId: 'b'.repeat(64) }))
  await assertFails(setDoc(marker, { ...decrypting, salt: generateNoteSalt() }))
  await setDoc(marker, decrypting)
  await assertFails(setDoc(marker, ready))
  await assertFails(setDoc(marker, enrolling))
  await assertFails(deleteDoc(marker))
  await assertFails(setDoc(marker, { ...off, salt }))
  await assertFails(setDoc(marker, { ...off, keyId: 'b'.repeat(64) }))
  await assertFails(setDoc(marker, { version: 2, status: 'off' }))
  await setDoc(stale, off)
  await assertFails(deleteDoc(marker))
  await assertFails(setDoc(marker, ready))
  await assertFails(setDoc(marker, enrolling))
  await setDoc(marker, { ...enrolling, keyId: 'b'.repeat(64), salt: generateNoteSalt() })
})

test('decrypting accepts only in-place ciphertext conversions until encryption is off', async () => {
  await a.start(session())
  const { key, salt } = await passwordSetup()
  const marker = doc(dbA, 'users/alice/security/notes')
  const enrolling = { version: 2, status: 'migrating', keyId: key.keyId, salt }
  const original = { ...note('retained'), groupId: 'group' }
  const sealed = await encryptNote(key, 'alice', 'session-a', 1, original)
  const record = { sessionId: 'session-a', sessionKey: recordId('session-a'), puff: 1, deleted: false }
  const ref = doc(dbA, 'users/alice/events', recordId('session-a', 1, original.id))
  const newRef = doc(dbA, 'users/alice/events', recordId('session-a', 1, 'added'))
  const converted = { ...record, decryptedFromIv: sealed.sealed.iv, event: original }
  await assertFails(setDoc(ref, converted))
  await setDoc(marker, enrolling)
  await setDoc(marker, { ...enrolling, status: 'ready' })
  await setDoc(ref, { ...record, event: sealed })
  await assertFails(setDoc(ref, { ...converted, event: sealed }))
  const decrypting = { ...enrolling, status: 'decrypting' }
  const atomic = writeBatch(dbA)
  atomic.set(marker, decrypting)
  atomic.set(ref, { ...record, event: sealed })
  await assertFails(atomic.commit())
  await setDoc(marker, decrypting)
  await assertFails(setDoc(newRef, { ...record, event: note('added') }))
  await assertFails(setDoc(newRef, { ...record, event: sealed }))
  // An old browser could have queued this precise note before encryption began.
  await assertFails(setDoc(ref, { ...record, event: { ...original, text: 'outdated text' } }))
  await assertFails(setDoc(ref, { ...converted, decryptedFromIv: 'another iv' }))
  for (const change of [{ id: 'another' }, { at: 123 }, { groupId: 'another' }, { sealed: sealed.sealed }]) {
    await assertFails(setDoc(ref, { ...converted, event: { ...original, ...change } }))
  }
  await setDoc(ref, converted)
  await assertFails(setDoc(ref, { ...record, event: { ...original, text: 'edit' } }))
  await assertFails(setDoc(ref, { ...record, event: sealed }))
  await setDoc(marker, { version: 2, status: 'off', keyId: key.keyId })
  await setDoc(newRef, { ...record, event: note('added') })
  await assertFails(setDoc(newRef, { ...converted, event: note('added') }))
  await setDoc(ref, { ...record, event: { ...original, text: 'ordinary edit' } })
  await assertFails(setDoc(ref, { ...record, event: sealed }))
})

test('unsupported account policies stay intact when password enrollment or migration is attempted', async () => {
  const { key, salt } = await passwordSetup()
  await a.start(session())
  await a.addEvent('session-a', 1, note('keep'))
  const eventRef = doc(dbA, 'users/alice/events', recordId('session-a', 1, 'keep'))
  const marker = doc(dbA, 'users/alice/security/notes')
  const original = (await getDoc(eventRef)).data()!
  const next = { version: 2, keyId: key.keyId, salt, status: 'migrating' }
  for (const unsupported of [
    { version: 1, keyId: key.keyId, status: 'migrating' },
    { ...next, unexpected: 'field' },
  ]) {
    await env.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore() as unknown as Firestore, marker.path), unsupported)
    })
    await assert.rejects(enablePasswordEncryption(dbA, 'alice', key, salt), /unfamiliar/i)
    await assert.rejects(migrateEncryptedNotes(dbB, 'alice', key), /unfamiliar/i)
    await assertFails(setDoc(marker, next))
    await assertFails(setDoc(eventRef, original))
    const sealed = await encryptNote(key, 'alice', 'session-a', 1, note('keep'))
    await assertFails(setDoc(eventRef, { ...original, event: sealed }))
    assert.deepEqual((await getDoc(marker)).data(), unsupported)
    assert.deepEqual((await getDoc(eventRef)).data(), original)
  }
})

test('concurrent password setups keep one configuration and its password opens migrated notes', async () => {
  await a.start(session())
  const original = { ...note('before-setup'), text: 'Keep the earlier recording.' }
  await a.addEvent('session-a', 1, original)
  const passwords = [testPassword, 'A different woodland password 43!']
  const choices = await Promise.all(passwords.map(passwordSetup))
  const attempts = await Promise.allSettled(
    choices.map(({ key, salt }, i) => enablePasswordEncryption(i === 0 ? dbA : dbB, 'alice', key, salt)),
  )
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1)
  const winner = attempts.findIndex(result => result.status === 'fulfilled')
  const policy = parseNotePolicy((await getDoc(doc(dbB, 'users/alice/security/notes'))).data())!
  assert.deepEqual(policy, {
    version: 2,
    keyId: choices[winner].key.keyId,
    salt: choices[winner].salt,
    status: 'ready',
  })
  const otherDevice = await deriveNoteKey('alice', passwords[winner], policy.salt)
  assert.equal(otherDevice.keyId, policy.keyId)
  const stored = (await getDoc(doc(dbB, 'users/alice/events', recordId('session-a', 1, original.id)))).get('event')
  assert.equal('text' in stored, false)
  assert.deepEqual(await decryptNote(otherDevice, 'alice', 'session-a', 1, stored), original)
})

test('enabling note encryption rejects stale offline and same-batch plaintext writes', async () => {
  await a.start(session())
  const { key, salt } = await passwordSetup()
  const marker = doc(dbA, 'users/alice/security/notes')
  const policy = { version: 2, keyId: key.keyId, salt, status: 'migrating' }
  const path = 'users/alice/events/' + recordId('session-a', 1, 'old-client')
  const entry = {
    sessionId: 'session-a',
    sessionKey: recordId('session-a'),
    puff: 1,
    event: note('old-client'),
    deleted: false,
  }
  const atomic = writeBatch(dbA)
  atomic.set(marker, policy)
  atomic.set(doc(dbA, path), entry)
  await assertFails(atomic.commit())
  await disableNetwork(dbB)
  const queued = assertFails(setDoc(doc(dbB, path), entry))
  try {
    await setDoc(marker, policy)
  } finally {
    await enableNetwork(dbB)
  }
  await queued
  const ref = doc(dbA, path)
  const sealed = await encryptNote(key, 'alice', entry.sessionId, entry.puff, entry.event)
  await setDoc(ref, { ...entry, event: sealed })
  const badEnvelopes = [
    { ...sealed.sealed, v: 2 },
    { ...sealed.sealed, keyId: '0'.repeat(64) },
    { ...sealed.sealed, iv: 'bad' },
    { ...sealed.sealed, data: 'AAAA' },
    { ...sealed.sealed, data: '?'.repeat(24) },
    { ...sealed.sealed, data: 'A'.repeat(23) + '=' },
    { ...sealed.sealed, text: 'extra' },
  ]
  for (const envelope of badEnvelopes)
    await assertFails(setDoc(ref, { ...entry, event: { ...sealed, sealed: envelope } }))
  for (const event of [
    entry.event,
    { ...sealed, text: 'extra' },
    { ...sealed, groupId: 123 },
    { ...entry.event, kind: 'mood', emoji: '🙂', label: 'Calm' },
  ])
    await assertFails(setDoc(ref, { ...entry, event }))
  await assertFails(setDoc(ref, { ...entry, event: sealed, text: 'extra' }))
  const other = authenticated('bob')
  const foreignRef = doc(other, path)
  await assertFails(getDoc(foreignRef))
  await assertFails(setDoc(foreignRef, { ...entry, event: sealed }))
  await b.addEvent('session-a', 1, { id: 'mood', kind: 'mood', at: 1100, emoji: '🙂', label: 'Calm' })
  await b.removeEvent('session-a', 1, 'old-client')
  assert.deepEqual((await getDoc(ref)).data(), { sessionId: 'session-a', puff: 1, deleted: true })
})

test('history migration encrypts retained notes across pages, strips old tombstones and preserves mood and session data', async () => {
  const id = 'past/🍃'
  await a.start(session(id))
  const legacy = { ...note('z-legacy'), groupId: 'group', text: 'private 🌱 text' }
  await a.addEvent(id, 1, legacy)
  await a.finish(id, 1, 2000)
  const events = collection(dbA, 'users/alice/events')
  const legacyRef = doc(events, recordId(id, 1, legacy.id))
  const deadRef = doc(events, recordId(id, 1, 'deleted'))
  const orphanRef = doc(events, recordId('removed', 1, 'old'))
  const discardedRef = doc(events, recordId(id, 2, 'old'))
  const parentRef = doc(dbA, 'users/alice/sessions', recordId(id))
  const puffRef = doc(dbA, 'users/alice/puffs', recordId(id, 1))
  const mood = { id: 'mood', kind: 'mood', at: 1100, emoji: '🙂', label: 'Fine' }
  const moodRecord = { sessionId: id, sessionKey: recordId(id), puff: 1, event: mood, deleted: false }
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    const batch = writeBatch(db)
    batch.set(doc(db, legacyRef.path), { sessionId: id, puff: 1, deleted: false, event: legacy })
    batch.set(doc(db, deadRef.path), { sessionId: id, puff: 1, deleted: true, event: note('old tombstone payload') })
    batch.set(doc(db, orphanRef.path), { sessionId: 'removed', puff: 1, deleted: false, event: note('orphan') })
    batch.set(doc(db, discardedRef.path), { sessionId: id, puff: 2, deleted: false, event: note('discarded') })
    batch.update(doc(db, parentRef.path), { lastPuff: 2, puffNumbers: [1] })
    // Older notes without sessionKey and a second page beyond these mood events.
    for (let i = 0; i < 204; i++) {
      const event = { ...mood, id: 'mood-' + i }
      batch.set(doc(db, events.path, recordId(id, 1, event.id)), { ...moodRecord, event })
    }
    await batch.commit()
  })
  const parentBefore = (await getDoc(parentRef)).data()
  const puffBefore = (await getDoc(puffRef)).data()
  const moodsBefore = (await getDocs(events)).docs
    .filter(row => row.get('event.kind') === 'mood')
    .map(row => row.data())
  const { key, salt } = await passwordSetup()
  await Promise.all([
    enablePasswordEncryption(dbA, 'alice', key, salt),
    enablePasswordEncryption(dbB, 'alice', key, salt),
  ])
  const encrypted = (await getDoc(legacyRef)).data()!
  assert.equal(encrypted.sessionKey, recordId(id))
  assert.equal('text' in encrypted.event, false)
  assert.deepEqual(await decryptNote(key, 'alice', id, 1, encrypted.event), legacy)
  assert.deepEqual((await getDoc(deadRef)).data(), { sessionId: id, puff: 1, deleted: true })
  assert.equal((await getDoc(orphanRef)).exists(), false)
  assert.equal((await getDoc(discardedRef)).exists(), false)
  assert.deepEqual((await getDoc(parentRef)).data(), parentBefore)
  assert.deepEqual((await getDoc(puffRef)).data(), puffBefore)
  assert.deepEqual(
    (await getDocs(events)).docs.filter(row => row.get('event.kind') === 'mood').map(row => row.data()),
    moodsBefore,
  )
  await migrateEncryptedNotes(dbA, 'alice', key)
  assert.deepEqual((await getDoc(legacyRef)).data(), encrypted)
})

test('a failed history migration keeps its policy and can retry a repaired note', async () => {
  const id = 'session-a'
  await a.start(session(id))
  const ref = doc(dbA, 'users/alice/events', recordId(id, 1, 'damaged'))
  const record = { sessionId: id, sessionKey: recordId(id), puff: 1, deleted: false }
  const damaged = { ...note('damaged'), text: null }
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    await setDoc(doc(db, ref.path), { ...record, event: damaged })
  })
  const { key, salt } = await passwordSetup()
  let registered = false
  await assert.rejects(
    enablePasswordEncryption(dbA, 'alice', key, salt, async () => {
      const policy = (await getDoc(doc(dbB, 'users/alice/security/notes'))).data()
      registered = policy?.keyId === key.keyId && policy.salt === salt
    }),
    /could not be encrypted/i,
  )
  assert.equal(registered, true, 'the browser can remember the confirmed key before migration finishes')
  assert.deepEqual((await getDoc(ref)).get('event'), damaged)
  const policy = doc(dbB, 'users/alice/security/notes')
  assert.equal((await getDoc(policy)).get('status'), 'migrating')
  const restored = await encryptNote(key, 'alice', id, 1, note('damaged'))
  await setDoc(ref, { ...record, event: restored })
  await migrateEncryptedNotes(dbB, 'alice', key)
  assert.equal((await getDoc(policy)).get('status'), 'ready')
  assert.deepEqual((await getDoc(ref)).get('event'), restored)
})

test('rules accept a full-size encrypted journal note', async () => {
  const id = 'session-a'
  await a.start(session(id))
  const { key, salt } = await passwordSetup()
  await enablePasswordEncryption(dbA, 'alice', key, salt)
  const max = { ...note('max'), text: '葉'.repeat(256 * 1024) }
  const encrypted = await encryptNote(key, 'alice', id, 1, max)
  const ref = doc(dbA, 'users/alice/events', recordId(id, 1, max.id))
  await setDoc(ref, { sessionId: id, sessionKey: recordId(id), puff: 1, deleted: false, event: encrypted })
  assert.deepEqual(await decryptNote(key, 'alice', id, 1, (await getDoc(ref)).get('event')), max)
})

function watchScope(t: TestContext, scope: 'active' | { sessionId: string; localActive?: boolean }) {
  const changes = new EventEmitter()
  const updates = on(changes, 'store', { signal: t.signal })
  const stop = b.subscribe(
    ({ pending, cached, store }) => {
      if (!pending && !cached) changes.emit('store', store)
    },
    error => changes.emit('error', error),
    scope,
  )
  t.after(async () => {
    stop()
    await updates.return?.()
  })
  return async (matches = (_store: Store) => true): Promise<Store> => {
    for (;;) {
      const { value } = await updates.next()
      const [store] = value as [Store]
      if (matches(store)) return store
    }
  }
}

// Only device A seeds data. Reading device B's cache while its listener is
// attached catches broad network queries even if the UI filters their results.
async function assertCachedSessions(expectedIds: string[]) {
  for (const name of ['sessions', 'puffs', 'events']) {
    const snapshot = await getDocsFromCache(collection(dbB, 'users/alice', name))
    const ids = snapshot.docs.map(row => row.get(name === 'sessions' ? 'id' : 'sessionId'))
    assert.deepEqual([...new Set(ids)].sort(), [...expectedIds].sort(), name)
  }
}

async function startWithNote(id: string) {
  await a.start(session(id))
  await a.addEvent(id, 1, note(id))
}

test('offline start stages a session and its notes without changing the account active session', async t => {
  const local = session('offline')
  const offlineNote = { ...note('offline note'), at: Date.now() + 60_000 }
  await a.start(session('other-device'))
  await disableNetwork(dbB)
  let staged: Promise<void>
  let noteSaved: Promise<void>
  try {
    staged = b.stageOfflineStart(local)
    noteSaved = b.addEvent(local.id, 1, offlineNote)
    const snapshot = await new Promise<CloudSnapshot>((resolve, reject) => {
      const stop = b.subscribe(
        value => {
          if (value.store.active?.puffs[0]?.events.length) resolve(value)
        },
        reject,
        { sessionId: local.id, localActive: true },
      )
      t.after(stop)
    })
    assert.equal(snapshot.store.active?.id, local.id)
    assert.equal(snapshot.cached, true)
  } finally {
    await enableNetwork(dbB)
  }
  await Promise.all([staged, noteSaved])
  assert.equal((await a.read()).active?.id, 'other-device')
  const nextStore = watchScope(t, { sessionId: local.id, localActive: true })
  assert.equal((await nextStore()).active?.id, local.id)
  assert.equal(await b.reconcileOfflineSession(local, 'local'), 'filed')
  assert.equal(await b.reconcileOfflineSession(local, 'local'), 'finished')
  const store = await a.read()
  assert.equal(store.active?.id, 'other-device')
  assert.equal(store.sessions.length, 1)
  assert.deepEqual(store.sessions[0].puffs[0].events, [offlineNote])
  assert.ok(store.sessions[0].endedAt! >= offlineNote.at, 'Include events from a device with a faster clock')
  assert.equal(store.sessions[0].puffs[0].endedAt, store.sessions[0].endedAt)
})

test('a later event on a staged offline session survives an earlier queued end time', async () => {
  const local = session('offline')
  await b.stageOfflineStart(local)
  await a.start(session('different'))
  await b.addEvent(local.id, 1, { ...note('late'), at: 2400 })
  assert.equal(await b.reconcileOfflineSession({ ...local, endedAt: 2000 }, 'local'), 'changed')
  const store = await a.read()
  assert.equal(store.active?.id, 'different')
  assert.equal(store.sessions[0]?.id, local.id)
  assert.equal(store.sessions[0].endedAt, 2400)
  assert.equal(store.sessions[0].puffs[0].endedAt, 2400)
  assert.equal(store.sessions[0].puffs[0].events[0].id, 'late')
})

test('offline start or finish can recover a missing staged batch with its original times', async () => {
  const local = session('offline')
  assert.equal(await a.reconcileOfflineSession(local, 'local'), 'active')
  assert.equal(await b.reconcileOfflineSession(local, 'local'), 'active')
  await b.addEvent(local.id, 1, note('before disconnect'))
  const finished = { ...local, endedAt: 2200 }
  assert.equal(await a.reconcileOfflineSession(finished, 'local'), 'finished')
  assert.equal(await a.reconcileOfflineSession(finished, 'local'), 'finished')
  await b.start(session('another device'))
  const second = { ...session('second-offline'), endedAt: 3100 }
  assert.equal(await a.reconcileOfflineSession(second, 'local'), 'finished')
  const store = await b.read()
  assert.equal(store.active?.id, 'another device')
  assert.deepEqual(
    store.sessions.map(s => [s.id, s.startedAt, s.endedAt, s.puffs[0].endedAt]),
    [
      ['offline', 1000, 2200, 2200],
      ['second-offline', 1000, 3100, 3100],
    ],
  )
  assert.deepEqual(store.sessions[0].puffs[0].events, [note('before disconnect')])
})

test('offline finish of a cached session respects remote changes, completion and deletion', async () => {
  const local = session()
  const finished = { ...local, endedAt: 2000 }
  await a.start(local)
  await b.another(local.id, 1, 1500)
  assert.equal(await a.reconcileOfflineSession(finished, 'cloud'), 'changed')
  assert.equal((await b.read()).active?.puffs.length, 2)
  await b.finish(local.id, 2, 2100)
  await b.start(session('different'))
  assert.equal(await a.reconcileOfflineSession(finished, 'cloud'), 'changed')
  assert.equal((await b.read()).sessions[0].endedAt, 2100)
  await b.removeSession(local.id)
  assert.equal(await a.reconcileOfflineSession(finished, 'cloud'), 'deleted')
  assert.equal(await a.reconcileOfflineSession(finished, 'local'), 'deleted')
  assert.deepEqual((await b.read()).sessions, [])
  assert.equal((await b.read()).active?.id, 'different')
  assert.equal(await a.reconcileOfflineSession({ ...finished, id: 'absent' }, 'cloud'), 'deleted')
})

test('a stale offline finish cannot close a resumed session or cut off newer events', async () => {
  const local = session('resumed')
  const finished = { ...local, endedAt: 2000 }
  await b.start(local)
  await b.addEvent(local.id, 1, { ...note('later'), at: 2250 })
  assert.equal(await a.reconcileOfflineSession(finished, 'cloud'), 'changed')
  const afterNote = { ...finished, endedAt: 2300 }
  assert.equal(await a.reconcileOfflineSession(afterNote, 'cloud'), 'finished')
  await b.resume(local.id)
  assert.equal(await a.reconcileOfflineSession(afterNote, 'cloud'), 'changed')
  const resumed = (await b.read()).active!
  assert.equal(resumed.id, local.id)
  assert.equal(resumed.lifecycleRevision, 1)
  assert.equal(await a.reconcileOfflineSession({ ...resumed, endedAt: 2500 }, 'cloud'), 'finished')
  assert.equal(await a.reconcileOfflineSession({ ...local, endedAt: 2500 }, 'cloud'), 'changed')
  const backup = exportJSON(await b.read())
  assert.equal(backup.includes('lifecycleRevision'), false)
  assert.equal(parseImport(backup).sessions[0].id, local.id)
})

test('history previews page parent records with stable ties and keep live cursor boundaries contiguous', async t => {
  const ids = Array.from({ length: 49 }, (_, i) => String(49 - i).padStart(2, '0'))
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    const batch = writeBatch(db)
    for (const id of [...ids, 'current', 'old-tombstone']) {
      const { puffs, ...record } = session(id)
      const startedAt = ids.includes(id) ? Math.floor(Number(id) / 2) : 100
      batch.set(doc(db, 'users/alice/sessions', recordId(id)), {
        ...record,
        startedAt,
        endedAt: id === 'current' ? null : 1000,
        lastPuff: 5,
        ...(id === '49' ? { puffNumbers: [2, 4] } : {}),
        deleted: id === 'old-tombstone',
      })
      batch.set(doc(db, 'users/alice/puffs', recordId(id, 1)), { sessionId: id, n: puffs[0].n })
      batch.set(doc(db, 'users/alice/events', recordId(id, 1, 'note')), { sessionId: id, puff: 1, event: note(id) })
    }
    batch.set(doc(db, 'users/alice/sessions', recordId('sealed')), { id: 'sealed', deleted: true })
    await batch.commit()
  })

  const changes = new EventEmitter()
  const updates = on(changes, 'page', { signal: t.signal })
  const watch = b.subscribeHistory(
    page => changes.emit('page', page),
    e => changes.emit('error', e),
  )
  t.after(async () => {
    watch.stop()
    await updates.return?.()
  })
  const next = async (matches = (_page: HistoryPage) => true): Promise<HistoryPage> => {
    for (;;) {
      const { value } = await updates.next()
      const [page] = value as [HistoryPage]
      if (!page.cached && !page.loading && matches(page)) return page
    }
  }
  let page = await next()
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ids.slice(0, 20),
  )
  assert.deepEqual(page.sessions[0], {
    id: '49',
    date: '2026-09-12',
    strain: session().strain,
    grams: 0.5,
    startedAt: 24,
    endedAt: 1000,
    puffCount: 2,
  })
  assert.equal(page.sessions[1].puffCount, 5)
  assert.equal(page.hasMore, true)
  assert.ok((await getDocsFromCache(collection(dbB, 'users/alice/sessions'))).size <= 25)
  for (const group of ['puffs', 'events']) {
    assert.equal((await getDocsFromCache(collection(dbB, 'users/alice', group))).empty, true, group)
  }
  watch.loadMore()
  watch.loadMore()
  page = await next(p => p.sessions.length === 40)
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ids.slice(0, 40),
  )
  assert.equal(page.hasMore, true)
  await setDoc(doc(dbA, 'users/alice/sessions', recordId('24')), { grams: 0.75 }, { merge: true })
  page = await next(p => p.sessions.find(s => s.id === '24')?.grams === 0.75)
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ids.slice(0, 40),
  )

  await a.start({ ...session('newest'), startedAt: 2000 })
  await a.finish('newest', 1, 3000)
  page = await next(p => p.sessions[0]?.id === 'newest')
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ['newest', ...ids.slice(0, 39)],
  )
  await a.removeSession('40')
  page = await next(p => !p.sessions.some(s => s.id === '40'))
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ['newest', ...ids.filter(id => id !== '40').slice(0, 39)],
  )
  await a.resume('newest')
  page = await next(p => !p.sessions.some(s => s.id === 'newest'))
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ids.filter(id => id !== '40').slice(0, 40),
  )
  watch.loadMore()
  page = await next(p => !p.hasMore)
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ids.filter(id => id !== '40'),
  )
})

test('active scope leaves archived journal documents unread on an idle open', async t => {
  await startWithNote('archived')
  await a.finish('archived', 1, 2000)
  const nextStore = watchScope(t, 'active')
  const store = await nextStore()
  await assertCachedSessions([])
  assert.equal(store.active, null)
  assert.deepEqual(store.sessions, [])
})

test('active scope follows sessions started and ended by another device', async t => {
  const nextStore = watchScope(t, 'active')
  assert.equal((await nextStore()).active, null)
  for (const id of ['first', 'second/legacy']) {
    await startWithNote(id)
    const started = await nextStore(store => store.active?.id === id && store.active.puffs[0]?.events.length === 1)
    assert.equal(started.active?.puffs[0].events[0].id, id)
    assert.deepEqual(started.sessions, [])
    await a.finish(id, 1, 2000)
    await nextStore(store => store.active === null)
  }
})

test('detail scope reads only the selected journal and current active session', async t => {
  const selected = 'view/legacy'
  for (const id of ['unrelated', selected]) {
    await startWithNote(id)
    await a.finish(id, 1, 2000)
  }
  await startWithNote('live')
  const nextStore = watchScope(t, { sessionId: selected })
  const store = await nextStore(value => value.active?.id === 'live' && value.sessions.some(s => s.id === selected))
  await assertCachedSessions([selected, 'live'])
  assert.deepEqual(
    store.sessions.map(s => s.id),
    [selected],
  )
  assert.equal(store.sessions[0].puffs[0].events[0].id, selected)
  assert.equal(store.active?.puffs[0].events[0].id, 'live')
})

test('a parent-only offline preview reports incomplete detail until its children sync', { timeout: 8000 }, async t => {
  const id = 'cached-preview'
  await startWithNote(id)
  await a.finish(id, 1, 2000)
  await new Promise<void>((resolve, reject) => {
    const history = b.subscribeHistory(page => {
      if (!page.cached && page.sessions.some(s => s.id === id)) resolve()
    }, reject)
    t.after(history.stop)
  })
  await disableNetwork(dbB)
  const changes = new EventEmitter()
  const updates = on(changes, 'data', { signal: t.signal })
  const stop = b.subscribe(
    snapshot => changes.emit('data', snapshot),
    e => changes.emit('error', e),
    { sessionId: id },
  )
  t.after(async () => {
    stop()
    await updates.return?.()
  })
  const next = async (): Promise<CloudSnapshot> => (await updates.next()).value[0]
  const offline = await next()
  assert.equal(offline.incomplete, true)
  assert.equal(offline.cached, true)
  assert.deepEqual(offline.store.sessions, [])
  await enableNetwork(dbB)
  let online = await next()
  while (online.cached) online = await next()
  assert.equal(online.incomplete, undefined)
  assert.equal(online.store.sessions[0].id, id)
  assert.equal(online.store.sessions[0].puffs[0].events[0].id, id)
})

test('custom strain lookup reads only custom session documents and returns finished entries newest first', async t => {
  // An unfiltered session query or a read of puffs, events or state must fail,
  // even when the caller would ultimately discard those documents.
  const restricted = await initializeTestEnvironment({
    projectId: 'demo-puff-buddy-custom-strains',
    firestore: {
      ...emulator,
      rules: `
      rules_version = '2';
      service cloud.firestore {
        match /databases/{database}/documents/users/{uid}/sessions/{id} {
          allow read: if request.auth.uid == uid && resource.data.strain.custom == true;
        }
      }`,
    },
  })
  t.after(() => restricted.cleanup())
  await restricted.clearFirestore()
  await restricted.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    const batch = writeBatch(db)
    for (const [index, id] of ['a-older', 'z-newer', 'catalog', 'active', 'deleted'].entries()) {
      const { puffs, ...entry } = session(id)
      const strain = { name: id, type: 'hybrid', ...(id === 'catalog' ? {} : { custom: true }) }
      batch.set(doc(db, 'users/alice/sessions', recordId(id)), {
        ...entry,
        strain,
        startedAt: 1000 + index,
        endedAt: id === 'active' ? null : 2000,
        lastPuff: puffs.length,
        deleted: id === 'deleted',
      })
    }
    await batch.commit()
  })
  const db = restricted.authenticatedContext('alice').firestore() as unknown as Firestore
  const strains = await new SessionRepository(db, 'alice').customStrains()
  assert.deepEqual(
    strains,
    ['z-newer', 'a-older'].map(name => ({ strain: { name, type: 'hybrid', custom: true } })),
  )
})

for (const scope of ['all', 'active'] as const)
  test(`optimistic puff, note and finish queue drains through ${scope} Firestore snapshots`, async () => {
    await a.start(session())
    const initial = await a.read()
    let done = () => {},
      fail = (_error: unknown) => {}
    const drained = new Promise<void>((resolve, reject) => {
      done = resolve
      fail = reject
    })
    let submitted = false
    const queue = new OptimisticQueue(
      initial,
      (_store, pending) => {
        if (submitted && !pending) done()
      },
      fail,
    )
    const stop = a.subscribe(snapshot => queue.receive(snapshot.store), fail, scope)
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
    } finally {
      stop()
    }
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
    assert.deepEqual(
      store.active?.puffs[0].events.map(e => e.id),
      ['phone', 'computer'],
    )
  } finally {
    stop()
  }
})

test('only one concurrent start succeeds and the loser cannot replace it', async () => {
  const results = await Promise.allSettled([a.start(session('phone')), b.start(session('computer'))])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  const left = await a.read(),
    right = await b.read()
  assert.equal(left.active?.id, right.active?.id)
  assert.ok(left.active)
})

test('next-puff updates never temporarily remove the active session from live subscribers', async () => {
  await a.start(session())
  let loaded = false,
    lostActive = false,
    stop = () => {},
    initial = () => {}
  const first = new Promise<void>(resolve => {
    initial = resolve
  })
  const advanced = new Promise<void>((resolve, reject) => {
    stop = b.subscribe(snapshot => {
      if (loaded && !snapshot.store.active) lostActive = true
      if (snapshot.store.active?.puffs.length === 1) {
        loaded = true
        initial()
      }
      if (snapshot.store.active?.puffs.length === 2) resolve()
    }, reject)
  })
  try {
    await first
    await a.another('session-a', 1, 2000)
    await advanced
    assert.equal(lostActive, false)
  } finally {
    stop()
  }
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
  } finally {
    await enableNetwork(dbB)
  }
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
  await assertFails(a.addEvent('session-a', 2, note('late-offline-note')))
  const edited = (await b.read()).sessions[0]
  assert.deepEqual(
    edited.puffs.map(p => p.n),
    [1, 3],
  )
  assert.deepEqual(
    edited.puffs.flatMap(p => p.events.map(e => e.id)),
    ['keep-first', 'keep-last'],
  )
  assert.equal(edited.endedAt, 4000)
  await b.resume('session-a')
  await a.another('session-a', 3, 5000)
  await a.finish('session-a', 4, 6000)
  assert.deepEqual(
    (await a.read()).sessions[0].puffs.map(p => p.n),
    [1, 3, 4],
  )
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
  let stop = () => {},
    initial = () => {},
    loaded = false,
    lostActive = false
  const first = new Promise<void>(resolve => {
    initial = resolve
  })
  const resumed = new Promise<void>((resolve, reject) => {
    stop = b.subscribe(snapshot => {
      if (loaded && !snapshot.store.active) lostActive = true
      if (snapshot.store.active?.puffs.length === 2) {
        loaded = true
        initial()
      }
      if (loaded && snapshot.store.active?.puffs.length === 1 && snapshot.store.active.puffs[0].endedAt === undefined)
        resolve()
    }, reject)
  })
  try {
    await first
    await a.discardPuff('session-a', 2)
    await resumed
    assert.equal(lostActive, false)
  } finally {
    stop()
  }
  await b.importData(backup, true)
  await assertFails(b.addEvent('session-a', 2, note('late-offline-note')))
  const active = (await a.read()).active!
  const kept = backup.active!.puffs[0]
  assert.deepEqual(active.puffs, [{ n: kept.n, startedAt: kept.startedAt, events: kept.events }])
  await b.addEvent('session-a', 1, note('continued'))
  await a.another('session-a', 1, 3000)
  const next = (await b.read()).active!
  assert.deepEqual(
    next.puffs.map(p => p.n),
    [1, 3],
  )
  assert.deepEqual(next.puffs[1].events, [])
  assert.deepEqual(
    next.puffs[0].events.map(e => e.id),
    ['continued', 'keep'],
  )
})

test('concurrent discards remove only the chosen puff and protect the final puff', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  const results = await Promise.allSettled([a.discardPuff('session-a', 2), b.discardPuff('session-a', 2)])
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
  await assert.rejects(b.discardPuff('session-a', 1), /at least one puff/)
  await assert.rejects(a.removeSession('session-a'), /active/)
  assert.deepEqual(
    (await a.read()).active?.puffs.map(p => p.n),
    [1],
  )
  await a.finish('session-a', 1, 3000)
  await assert.rejects(b.discardPuff('session-a', 1), /session changed/)
  assert.deepEqual(
    (await a.read()).sessions[0].puffs.map(p => p.n),
    [1],
  )
})

test('a new puff started on another device is preserved when discarding the previously selected puff', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  await Promise.all([a.discardPuff('session-a', 1), b.another('session-a', 2, 3000)])
  const active = (await b.read()).active!
  assert.deepEqual(
    active.puffs.map(p => p.n),
    [2, 3],
  )
  assert.equal(active.puffs[0].endedAt, 3000)
  assert.equal(active.puffs[1].endedAt, undefined)
})

test('migrating a live backup after discarding its current puff keeps the previous puff open and skips discarded numbers', async () => {
  const local = { ...session(), lastPuff: 3 }
  local.puffs[0].events.push(note('retained'))
  await a.importData(parseImport(exportJSON({ version: 1, sessions: [], active: local })), true)
  assert.deepEqual((await b.read()).active, local)
  await b.another('session-a', 1, 2000)
  assert.deepEqual(
    (await a.read()).active?.puffs.map(p => p.n),
    [1, 4],
  )
})

test('concurrent puff deletions merge; removing the last puff does not reuse its identity', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  await a.another('session-a', 2, 3000)
  await a.finish('session-a', 3, 4000)
  await Promise.all([a.removePuffs('session-a', [2]), b.removePuffs('session-a', [3])])
  assert.deepEqual(
    (await a.read()).sessions[0].puffs.map(p => p.n),
    [1],
  )
  await b.resume('session-a')
  assert.equal((await a.read()).active?.puffs[0].endedAt, undefined)
  await a.another('session-a', 1, 5000)
  await assertFails(b.addEvent('session-a', 3, note('stale-last-puff')))
  const active = (await a.read()).active!
  assert.deepEqual(
    active.puffs.map(p => p.n),
    [1, 4],
  )
  assert.deepEqual(
    active.puffs.flatMap(p => p.events),
    [],
  )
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
  assert.deepEqual(
    (await a.read()).active?.puffs.map(p => p.n),
    [2],
  )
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
  assert.deepEqual(
    (await b.read()).active?.puffs.map(p => p.n),
    [1, 3, 4],
  )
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
    id: local.id,
    date: local.date,
    strain: local.strain,
    grams: local.grams,
    startedAt: local.startedAt,
    endedAt: 4000,
    lastPuff: 1,
    deleted: false,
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
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return storage.size
      },
      key: (i: number) => [...storage.keys()][i] ?? null,
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  })
  const original = JSON.stringify({ version: 1, sessions: [], active: session() })
  storage.set('puff-tracker.v1', original)
  const failing = {
    importData: async () => {
      throw new Error('network failure')
    },
  } as unknown as SessionRepository
  await assert.rejects(migrateDevice(failing, 'alice', deviceCopies('alice')[0]), /network failure/)
  assert.equal(storage.has('puff-tracker.v1'), false)
  const pending = deviceCopies('alice')[0]
  assert.equal(pending.raw, original)
  assert.equal(pending.kind, 'pending')
  assert.deepEqual(deviceCopies('bob'), [])
  await assert.rejects(migrateDevice(failing, 'bob', pending), /changed/)
  await migrateDevice(a, 'alice', pending)
  assert.equal(storage.size, 0)
  assert.equal((await a.read()).active?.id, 'session-a')
})

test('security rules deny valid foreign reads, writes and deletes in every collection', async () => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('valid'))
  const bob = authenticated('bob')
  const guest = env.unauthenticatedContext().firestore() as unknown as Firestore
  for (const name of ['sessions', 'puffs', 'events', 'state']) {
    const [existing] = (await getDocs(collection(dbA, 'users/alice', name))).docs
    assert.ok(existing)
    if (name === 'state') assert.equal(existing.id, 'active')
    await setDoc(existing.ref, existing.data())
    for (const attacker of [bob, guest]) {
      await assertFails(getDocs(collection(attacker, 'users/alice', name)))
      const target = doc(attacker, existing.ref.path)
      await assertFails(getDoc(target))
      await assertFails(setDoc(target, existing.data()))
      await assertFails(deleteDoc(target))
    }
  }
  for (const attacker of [bob, guest])
    await assertFails(setDoc(doc(attacker, 'erasedAccounts/alice'), { erased: true }))
  assert.deepEqual(await new SessionRepository(bob, 'bob').read(), { version: 1, active: null, sessions: [] })
  await assertFails(setDoc(doc(dbA, 'unexpected/path'), { hello: 'world' }))
  await assertFails(setDoc(doc(dbA, 'users/alice/events/bad'), { event: 'malformed' }))
})

test('deletions erase each payload and block direct rewrites, legacy writes and stale imports', async () => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('private'))
  const event = doc(dbA, 'users/alice/events', recordId('session-a', 1, 'private'))
  const oldEvent = (await getDoc(event)).data()!
  const backup = await a.read()
  await a.removeEvent('session-a', 1, 'private')
  await a.removeEvent('session-a', 1, 'private')
  assert.deepEqual((await getDoc(event)).data(), { sessionId: 'session-a', puff: 1, deleted: true })
  await assertFails(setDoc(event, oldEvent))
  await a.importData(backup, true)
  assert.equal((await a.read()).active!.puffs[0].events.length, 0)
  await a.another('session-a', 1, 2000)
  await a.addEvent('session-a', 2, note('keep'))
  await a.discardPuff('session-a', 1)
  assert.equal((await getDoc(event)).exists(), false)
  assert.equal((await getDoc(doc(dbA, 'users/alice/puffs', recordId('session-a', 1)))).exists(), false)
  await assertFails(setDoc(event, oldEvent))
  await assertFails(setDoc(event, { sessionId: 'session-a', puff: 1, event: note('private'), deleted: false }))
  const sessionDoc = doc(dbA, 'users/alice/sessions', recordId('session-a'))
  const original = (await getDoc(sessionDoc)).data()!
  await a.finish('session-a', 2, 3000)
  await a.removeSession('session-a')
  await a.removeSession('session-a')
  assert.deepEqual((await getDoc(sessionDoc)).data(), { id: 'session-a', deleted: true })
  await assertFails(setDoc(sessionDoc, original))
  await assertFails(b.addEvent('session-a', 2, note('late')))
  await a.importData(backup, true)
  for (const name of ['puffs', 'events']) assert.equal((await getDocs(collection(dbB, 'users/alice', name))).size, 0)
})

test('an offline event cannot reappear after its puff is removed on another device', async () => {
  await a.start(session())
  await a.another('session-a', 1, 2000)
  await b.read()
  await disableNetwork(dbB)
  const rejected = assertFails(b.addEvent('session-a', 2, note('offline')))
  try {
    await a.discardPuff('session-a', 2)
  } finally {
    await enableNetwork(dbB)
  }
  await rejected
  assert.equal((await getDocs(collection(dbA, 'users/alice/events'))).size, 0)
})

test('edited puffs lose all stored events while retained puffs and other sessions stay intact', async () => {
  await a.start(session('kept'))
  await a.addEvent('kept', 1, note('other'))
  await a.finish('kept', 1, 2000)
  await a.start(session())
  await a.addEvent('session-a', 1, note('erase'))
  await a.another('session-a', 1, 2000)
  await a.addEvent('session-a', 2, note('keep'))
  await a.finish('session-a', 2, 3000)
  await a.removePuffs('session-a', [1])
  await a.removePuffs('session-a', [1])
  for (const name of ['puffs', 'events']) assert.equal((await getDocs(collection(dbB, 'users/alice', name))).size, 2)
  await a.removeSession('session-a')
  assert.equal((await b.read()).sessions[0].puffs[0].events[0].id, 'other')
})

test('a stale device cannot allocate an unexpected puff after another device adds and discards one', async () => {
  await a.start(session())
  await b.another('session-a', 1, 2000)
  await b.discardPuff('session-a', 2)
  await assert.rejects(a.another('session-a', 1, 3000, 2), /another device/i)
  assert.deepEqual(
    (await b.read()).active!.puffs.map(p => p.n),
    [1],
  )
  await a.another('session-a', 1, 3000, 3)
})

test('only a recently authenticated owner may start or retry an account wipe', async () => {
  await a.start(session())
  const stale = authenticated('alice', 301)
  const future = authenticated('alice', -120)
  const seal = (db: Firestore) => setDoc(doc(db, 'erasedAccounts/alice'), { erased: true })
  await assertFails(seal(stale))
  await assertFails(seal(future))
  await assertFails(seal(authenticated('bob')))
  await b.addEvent('session-a', 1, note('still-writable'))
  await seal(authenticated('alice', 240))
  await assertFails(seal(stale))
  await assertFails(seal(future))
  await assertFails(setDoc(doc(dbA, 'erasedAccounts/alice'), { erased: false }))
  await seal(dbA)
  await assertFails(b.addEvent('session-a', 1, note('blocked')))
})

test('account erasure clears all batches, can retry after interruption and blocks stale credentials', async () => {
  const bob = new SessionRepository(authenticated('bob'), 'bob')
  await bob.start(session('other'))
  await a.start(session())
  await a.addEvent('session-a', 1, note('erase'))
  const backup = await b.read()
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    for (let group = 0; group < 3; group++) {
      const batch = writeBatch(db)
      for (let i = 0; i < 180; i++) batch.set(doc(db, 'users/alice/events', group + '-' + i), { event: note('legacy') })
      await batch.commit()
    }
  })
  await setDoc(doc(dbA, 'erasedAccounts/alice'), { erased: true })
  await assertFails(b.addEvent('session-a', 1, note('stale')))
  await a.eraseAccountData()
  await a.eraseAccountData()
  for (const name of ['sessions', 'puffs', 'events', 'state'])
    assert.equal((await getDocs(collection(dbB, 'users/alice', name))).size, 0)
  await assertFails(b.start(session('stale')))
  await assertFails(b.importData(backup, true))
  await assertFails(deleteDoc(doc(dbA, 'erasedAccounts/alice')))
  assert.equal((await bob.read()).active?.id, 'other')
  await bob.eraseAccountData()
  await assertFails(bob.start(session('no-recreation')))
})

// Observe the raw records from a different client. A filtered application
// snapshot alone cannot tell us whether the private payload has been erased.
async function waitForCleanup(name: string, clean: (rows: QuerySnapshot) => boolean) {
  let stopApp = () => {},
    stopObserver = () => {}
  try {
    await new Promise<void>((resolve, reject) => {
      stopObserver = onSnapshot(
        collection(dbA, 'users/alice', name),
        { includeMetadataChanges: true },
        rows => {
          if (!rows.metadata.fromCache && !rows.metadata.hasPendingWrites && clean(rows)) resolve()
        },
        reject,
      )
      stopApp = b.subscribe(() => {}, reject)
    })
  } finally {
    stopObserver()
    stopApp()
  }
}

test('many old deletions are scrubbed in bounded batches and account deletion removes their markers', async () => {
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    const batch = writeBatch(db)
    for (let i = 0; i < 215; i++) {
      const id = 'old-' + i
      batch.set(doc(db, 'users/alice/sessions', recordId(id)), { id, deleted: true, grams: 1 })
    }
    await batch.commit()
  })
  await waitForCleanup('sessions', rows => rows.size === 215 && rows.docs.every(d => d.data().grams === undefined))
  await a.eraseAccountData()
  assert.equal((await getDocs(collection(dbB, 'users/alice/sessions'))).size, 0)
})

test('a fresh server subscription scrubs old soft deletes and interrupted purges, preserving live data', async () => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('keep'))
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    const batch = writeBatch(db)
    batch.set(doc(db, 'users/alice/events', recordId('session-a', 1, 'removed')), {
      sessionId: 'session-a',
      puff: 1,
      deleted: true,
      event: note('removed'),
    })
    batch.update(doc(db, 'users/alice/sessions', recordId('session-a')), { lastPuff: 2, puffNumbers: [1] })
    batch.set(doc(db, 'users/alice/puffs', recordId('session-a', 2)), {
      sessionId: 'session-a',
      n: 2,
      startedAt: 2000,
      endedAt: null,
    })
    for (const id of ['legacy', 'interrupted']) {
      batch.set(doc(db, 'users/alice/sessions', recordId(id)), {
        id,
        deleted: true,
        ...(id === 'legacy' ? { strain: { name: 'erase' } } : {}),
      })
      batch.set(doc(db, 'users/alice/events', recordId(id, 1, 'old')), {
        sessionId: id,
        puff: 1,
        deleted: false,
        event: note('old'),
      })
    }
    await batch.commit()
  })
  await waitForCleanup('events', rows => rows.size === 2 && rows.docs.some(d => d.data().deleted && !d.data().event))
  assert.equal((await getDocs(collection(dbA, 'users/alice/puffs'))).size, 1)
  assert.deepEqual((await getDoc(doc(dbA, 'users/alice/sessions', recordId('legacy')))).data(), {
    id: 'legacy',
    deleted: true,
  })
  assert.deepEqual(
    (await a.read()).active!.puffs[0].events.map(e => e.id),
    ['keep'],
  )
})

test('damaged records never block the journal, and are neither changed nor deleted', async t => {
  await a.start(session())
  await a.addEvent('session-a', 1, note('keep'))
  await a.finish('session-a', 1, Date.now())
  const good = (await a.read()).sessions[0]
  const damagedSession = { ...good, id: 'broken', strain: null, endedAt: 5, lastPuff: 1, deleted: false, puffs: null }
  const damagedEvent = { sessionId: 'session-a', puff: 1, deleted: false, event: { id: 'bad', kind: 'note' } }
  const orphan = { sessionId: 'broken', puff: 1, deleted: false, event: note('inside') }
  const places = {
    'sessions/broken': damagedSession,
    ['events/' + recordId('session-a', 1, 'bad')]: damagedEvent,
    ['events/' + recordId('broken', 1, 'inside')]: orphan,
  }
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    const batch = writeBatch(db)
    for (const [path, data] of Object.entries(places)) batch.set(doc(db, 'users/alice/' + path), data)
    batch.set(doc(db, 'users/alice/sessions', recordId('broken')), damagedSession)
    await batch.commit()
  })

  for (const scope of ['all', 'active', { sessionId: 'session-a' }, { sessionId: 'broken' }] as const) {
    const snapshot = await new Promise<CloudSnapshot>((resolve, reject) => {
      const stop = a.subscribe(
        next => {
          if (!next.cached && !next.incomplete) resolve(next)
        },
        reject,
        scope,
      )
      t.after(stop)
    })
    const shown = snapshot.store.sessions.map(s => s.id)
    if (scope === 'all' || (typeof scope === 'object' && scope.sessionId === 'session-a')) {
      assert.deepEqual(shown, ['session-a'])
      assert.equal(snapshot.damage?.entries, 1)
    }
    if (typeof scope === 'object' && scope.sessionId === 'broken') assert.equal(snapshot.damage?.sessions.length, 1)
  }
  const page = await new Promise<HistoryPage>((resolve, reject) => {
    const history = a.subscribeHistory(next => {
      if (!next.loading && !next.cached) resolve(next)
    }, reject)
    t.after(history.stop)
  })
  assert.deepEqual(
    page.sessions.map(s => s.id),
    ['session-a'],
  )
  assert.equal(page.damaged?.length, 2)

  await assert.rejects(a.resume('broken'), /damaged data/)
  await assert.rejects(a.removePuffs('broken', [1]), /damaged data/)
  const backup = await a.importData({ active: null, sessions: [{ ...good, id: 'broken' }] }, false)
  assert.deepEqual([backup.added, backup.skipped], [0, 1])
  // The rest of the journal keeps working.
  await a.start({ ...session(), id: 'session-c' })
  assert.equal((await a.read()).active?.id, 'session-c')

  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore() as unknown as Firestore
    for (const [path, data] of Object.entries(places))
      assert.deepEqual((await getDoc(doc(db, 'users/alice/' + path))).data(), data, path)
  })
})

test('the old production rules reproduce the phone failure; updating rules and retrying recovers both sessions', async () => {
  const currentRules = await readFile('firestore.rules', 'utf8')
  // Reproduce the historical rejection of puffNumbers using the current rule set.
  const oldRules = currentRules
    .replace(", 'puffNumbers'", '')
    .replace('s.lastPuff >= 0', 's.lastPuff > 0')
    .replace(/^.*&& \(!\('puffNumbers'.*\r?\n/m, '')
  assert.notEqual(oldRules, currentRules)
  const projectId = 'demo-puff-buddy-phone-recovery'
  let oldEnv = await initializeTestEnvironment({ projectId, firestore: { rules: oldRules, ...emulator } })
  const storage = new Map<string, string>()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      get length() {
        return storage.size
      },
      key: (i: number) => [...storage.keys()][i] ?? null,
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  })
  const sessions = ['phone-one', 'phone-two'].map(id => {
    const s = session(id)
    s.puffs[0].events.push(note(id + '-note'))
    return closeSession(s)
  })
  const original = JSON.stringify({ version: 1, active: null, sessions })
  storage.set('puff-tracker.v1', original)
  try {
    await oldEnv.clearFirestore()
    const denied = new SessionRepository(
      oldEnv.authenticatedContext('alice').firestore() as unknown as Firestore,
      'alice',
    )
    await assert.rejects(
      migrateDevice(denied, 'alice', deviceCopies('alice')[0]),
      (e: { code?: string }) => e.code === 'permission-denied',
    )
    assert.equal(storage.has('puff-tracker.v1'), false)
    assert.equal(deviceCopies('alice')[0].raw, original)
    assert.equal(deviceCopies('alice')[0].data?.sessions.length, 2)
    assert.equal((await denied.read()).sessions.length, 0)
    await oldEnv.cleanup()
    oldEnv = await initializeTestEnvironment({ projectId, firestore: { rules: currentRules, ...emulator } })
    const repaired = new SessionRepository(
      oldEnv.authenticatedContext('alice').firestore() as unknown as Firestore,
      'alice',
    )
    const pending = deviceCopies('alice')[0]
    await migrateDevice(repaired, 'alice', pending)
    await assert.rejects(migrateDevice(repaired, 'alice', pending), /changed/)
    assert.deepEqual((await repaired.read()).sessions, sessions)
    assert.equal(storage.has('puff-tracker.v1'), false)
    assert.equal(storage.size, 0)
  } finally {
    await oldEnv.cleanup()
  }
})
