import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  setDoc,
  updateDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore'
import { recordId } from '../../src/cloud/model'
import { decryptNote, deriveNoteKey, generateNoteSalt } from '../../src/cloud/noteCrypto'
import * as vault from '../../src/cloud/noteVault'
import { SessionRepository } from '../../src/cloud/repository'

const uid = 'alice'
const id = 'session-before-decryption'
const note = (id: string) => ({ id, kind: 'note' as const, at: 1001, groupId: 'group', text: '私のメモ 🌱 ' + id })
const eventRef = (db: Firestore, eventId: string) => doc(db, 'users/alice/events', recordId(id, 1, eventId))

export function registerDecryptionCases(clients: () => { dbA: Firestore; dbB: Firestore }) {
  async function enrolled() {
    const { dbA, dbB } = clients()
    const salt = generateNoteSalt()
    const key = await deriveNoteKey(uid, 'a private test journal password', salt)
    await vault.enablePasswordEncryption(dbA, uid, key, salt)
    const repo = new SessionRepository(dbA, uid, key)
    await repo.start({
      id,
      date: '2026-12-01',
      strain: { name: 'Test', type: 'hybrid' },
      grams: 1,
      startedAt: 1000,
      puffs: [{ n: 1, startedAt: 1000, events: [] }],
    })
    return { dbA, dbB, key, salt, repo, marker: doc(dbB, 'users/alice/security/notes') }
  }

  test('turning off encryption recognizes only the exact disabled policy format', () => {
    const off = { version: 2, status: 'off', keyId: 'a'.repeat(64) }
    assert.equal(vault.parseNotePolicy(off), null)
    for (const invalid of [
      { ...off, version: 1 },
      { ...off, salt: generateNoteSalt() },
      { ...off, keyId: '' },
    ]) {
      assert.throws(() => vault.parseNotePolicy(invalid), /unfamiliar/i)
    }
  })

  test('turning off encryption restores notes across pages and allows a new journal password', async () => {
    const { dbA, dbB, key, salt, repo, marker } = await enrolled()
    for (const eventId of ['a-note', 'z-note', 'removed']) await repo.addEvent(id, 1, note(eventId))
    await repo.removeEvent(id, 1, 'removed')
    const events = collection(dbB, 'users/alice/events')
    const moods = writeBatch(dbB)
    for (let i = 0; i < 65; i++) {
      const event = { id: 'mood-' + i, at: 1001, kind: 'mood', emoji: '🙂', label: 'Happy' }
      moods.set(eventRef(dbB, event.id), { sessionId: id, sessionKey: recordId(id), puff: 1, deleted: false, event })
    }
    await moods.commit()
    const wrong = await deriveNoteKey(uid, 'another test journal password', salt)
    const unexpectedTrustChange = async () => assert.fail('Trust changed without an active decryption')
    await assert.rejects(vault.disablePasswordEncryption(dbA, uid, wrong, unexpectedTrustChange), /password/i)
    assert.equal((await getDocFromServer(marker)).get('status'), 'ready')
    await Promise.all([vault.disablePasswordEncryption(dbA, uid, key), vault.disablePasswordEncryption(dbB, uid, key)])
    assert.deepEqual((await getDocFromServer(marker)).data(), { version: 2, status: 'off', keyId: key.keyId })
    await vault.disablePasswordEncryption(dbB, uid, key, unexpectedTrustChange)
    await assert.rejects(vault.disablePasswordEncryption(dbB, uid, wrong))
    for (const eventId of ['a-note', 'z-note'])
      assert.deepEqual((await getDocFromServer(eventRef(dbB, eventId))).get('event'), note(eventId))
    assert.deepEqual((await getDocFromServer(eventRef(dbB, 'removed'))).data(), {
      sessionId: id,
      puff: 1,
      deleted: true,
    })
    assert.equal((await getDocsFromServer(events)).docs.filter(row => row.get('event.kind') === 'mood').length, 65)
    const plainRepo = new SessionRepository(dbB, uid)
    await plainRepo.addEvent(id, 1, note('after'))
    assert.deepEqual((await getDocFromServer(eventRef(dbB, 'after'))).get('event'), note('after'))
    const newSalt = generateNoteSalt()
    const newKey = await deriveNoteKey(uid, 'my new test journal password', newSalt)
    await vault.enablePasswordEncryption(dbA, uid, newKey, newSalt)
    await assert.rejects(vault.disablePasswordEncryption(dbB, uid, key), /password/i)
    assert.equal((await getDocFromServer(eventRef(dbB, 'z-note'))).get('decryptedFromIv'), undefined)
    const again = (await getDocFromServer(eventRef(dbB, 'after'))).get('event')
    assert.deepEqual(await decryptNote(newKey, uid, id, 1, again), note('after'))
  })

  test('turning off encryption retains an unreadable note and can resume from another browser', async () => {
    const { dbA, dbB, key, repo, marker } = await enrolled()
    await repo.addEvent(id, 1, note('one'))
    await repo.addEvent(id, 1, note('damaged'))
    const damaged = eventRef(dbB, 'damaged')
    const sealed = (await getDocFromServer(damaged)).get('event')
    const changed = { ...sealed, at: sealed.at + 1 }
    await updateDoc(damaged, { event: changed })
    let confirmed = false
    await assert.rejects(
      vault.disablePasswordEncryption(dbA, uid, key, async () => {
        assert.equal((await getDocFromServer(marker)).get('status'), 'decrypting')
        confirmed = true
      }),
      /could not be decrypted/i,
    )
    assert.ok(confirmed, 'the browser can save the trust choice for an interrupted decryption')
    assert.equal((await getDocFromServer(marker)).get('status'), 'decrypting')
    assert.deepEqual((await getDocFromServer(damaged)).get('event'), changed)
    await assert.rejects(vault.migrateEncryptedNotes(dbB, uid, key))
    // The owner removed the damaged event. A retry must respect the tombstone.
    await setDoc(damaged, { sessionId: id, puff: 1, deleted: true })
    await vault.disablePasswordEncryption(dbB, uid, key)
    assert.equal((await getDocFromServer(marker)).get('status'), 'off')
    assert.deepEqual((await getDocFromServer(eventRef(dbB, 'one'))).get('event'), note('one'))
    assert.equal((await getDocFromServer(damaged)).get('event'), undefined)
  })

  test('turning off encryption honors a note deleted while its browser is decrypting it', async t => {
    const { dbA, dbB, key, repo } = await enrolled()
    await repo.addEvent(id, 1, note('deleted-during-conversion'))
    const entered = Promise.withResolvers<void>()
    const proceed = Promise.withResolvers<void>()
    const decrypt = crypto.subtle.decrypt.bind(crypto.subtle)
    t.mock.method(crypto.subtle, 'decrypt', async (...args: Parameters<typeof decrypt>) => {
      entered.resolve()
      await proceed.promise
      return decrypt(...args)
    })
    const conversion = vault.disablePasswordEncryption(dbA, uid, key)
    const ref = eventRef(dbB, 'deleted-during-conversion')
    try {
      await Promise.race([entered.promise, conversion.then(() => assert.fail('Expected a note to be decrypted'))])
      await new SessionRepository(dbB, uid, key).removeEvent(id, 1, 'deleted-during-conversion')
    } finally {
      proceed.resolve()
    }
    await conversion
    assert.deepEqual((await getDocFromServer(ref)).data(), { sessionId: id, puff: 1, deleted: true })
  })
}
