import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as crypto from '../src/cloud/noteCrypto'
import type { EncryptedNote, NoteKey } from '../src/cloud/noteCrypto'

const uid = 'member'
const sessionId = 'imported/session'
const puff = 3
const note = { id: 'secret-note', at: 123, kind: 'note' as const, groupId: 'group', text: 'Private journal entry 🍃' }

const password = '  Café 🌿 journal password  '
const salt = 'ABEiM0RVZneImaq7zN3u/w=='
const keyForNotes = () => crypto.deriveNoteKey(uid, password, salt)

test('generated salts use 16 random bytes and reject non-canonical or malformed encodings', async () => {
  const generated = crypto.generateNoteSalt()
  assert.notEqual(generated, crypto.generateNoteSalt())
  assert.equal(crypto.isNoteSalt(generated), true)
  assert.equal(Buffer.from(generated, 'base64').length, 16)
  for (const invalid of [
    undefined,
    null,
    2,
    '',
    generated.slice(0, -2),
    generated + ' ',
    generated.slice(0, -3) + 'x==',
    'ab'.repeat(12),
    '!'.repeat(22) + '==',
  ]) {
    assert.equal(crypto.isNoteSalt(invalid), false)
  }
  await assert.rejects(crypto.deriveNoteKey(uid, password, 'bad'))
})

test('password length counts Unicode code points and rejects blank or malformed Unicode input', async () => {
  for (const allowed of ['🍃'.repeat(15), '🌿'.repeat(1024), 'a'.repeat(14) + ' ']) {
    assert.doesNotThrow(() => crypto.validateNotePassword(allowed))
  }
  for (const disallowed of ['', ' \t'.repeat(12), '🌿'.repeat(14), '🍃'.repeat(1025), 'x'.repeat(14) + '\uD800']) {
    assert.throws(() => crypto.validateNotePassword(disallowed))
  }
  await assert.rejects(crypto.deriveNoteKey(uid, 'short', salt))
})

test('the password derives a nonextractable AES key bound to the exact account, salt and normalized password', async () => {
  const original = await keyForNotes()
  assert.match(original.keyId, /^[a-f0-9]{64}$/)
  assert.equal(original.key.extractable, false)
  assert.deepEqual(original.key.algorithm, { name: 'AES-GCM', length: 256 })
  const encrypted = await crypto.encryptNote(original, uid, sessionId, puff, note)
  const restored = await crypto.deriveNoteKey(uid, password.normalize('NFD'), salt)
  assert.equal(restored.keyId, original.keyId)
  assert.deepEqual(await crypto.decryptNote(restored, uid, sessionId, puff, encrypted), note)
  for (const key of await Promise.all([
    crypto.deriveNoteKey(uid, password.trim(), salt),
    crypto.deriveNoteKey('other', password, salt),
    crypto.deriveNoteKey(uid, password, crypto.generateNoteSalt()),
  ])) {
    assert.notEqual(key.keyId, original.keyId)
    await assert.rejects(crypto.decryptNote({ ...key, keyId: original.keyId }, uid, sessionId, puff, encrypted))
  }
  const publicIdAsKey = await globalThis.crypto.subtle.importKey(
    'raw',
    Buffer.from(original.keyId, 'hex'),
    'AES-GCM',
    false,
    ['decrypt'],
  )
  await assert.rejects(
    crypto.decryptNote({ key: publicIdAsKey, keyId: original.keyId }, uid, sessionId, puff, encrypted),
  )
})

test('each write seals the entire text with a fresh 96-bit nonce and stores only the wire fields', async () => {
  const key = await keyForNotes()
  const seal = () => crypto.encryptNote(key, uid, sessionId, puff, note)
  const [first, second] = await Promise.all([seal(), seal()])
  assert.deepEqual(Object.keys(first).sort(), ['at', 'groupId', 'id', 'kind', 'sealed'])
  assert.deepEqual(Object.keys(first.sealed).sort(), ['data', 'iv', 'keyId', 'v'])
  assert.equal(first.sealed.v, 1)
  assert.equal(first.sealed.keyId, key.keyId)
  assert.equal(Buffer.from(first.sealed.iv, 'base64').length, 12)
  assert.notEqual(first.sealed.iv, second.sealed.iv)
  assert.notEqual(first.sealed.data, second.sealed.data)
  assert.ok(!Buffer.from(first.sealed.data, 'base64').includes(Buffer.from(note.text)))
})

test('a saved password-encrypted note opens using its original password and salt', async () => {
  // Independent fixture from Node PBKDF2, HKDF, AES-GCM, and UTF-16LE encoding.
  const key = await keyForNotes()
  const saved: EncryptedNote = {
    id: 'secret-note',
    at: 123,
    kind: 'note',
    groupId: 'group',
    sealed: {
      v: 1,
      keyId: '5f39385842bf8f45b5aca94520953e2a22df93b7fb7b28dc28bc576c616020ec',
      iv: 'ABEiM0RVZneImaq7',
      data: 'Wlm0JdpQ9GdBNM/9Lvs1HpIePwLr+K2VsB6v+zIhOyCDvL6B0kRr97gHLYjEyVZmPvnr40xEJBXH2Rkil/aFPg==',
    },
  }
  assert.deepEqual(await crypto.decryptNote(key, uid, sessionId, puff, saved), note)
})

test('empty, ungrouped, and maximum-size Unicode notes round-trip within the Firestore size limit', async () => {
  const key = await keyForNotes()
  for (const text of ['', '\uFEFF🌿 café e\u0301\n"\u0000\uD800', '私\u0001'.repeat(128 * 1024)]) {
    const ungrouped = { id: note.id, kind: note.kind, at: note.at, text }
    const encrypted = await crypto.encryptNote(key, uid, sessionId, puff, ungrouped)
    assert.ok(!('groupId' in encrypted))
    assert.ok(JSON.stringify(encrypted).length < 1024 * 1024)
    assert.deepEqual(await crypto.decryptNote(key, uid, sessionId, puff, encrypted), ungrouped)
  }
})

test('a different key, modified ciphertext, unsupported version, or changed event context cannot open a note', async () => {
  const key = await keyForNotes()
  const encrypted = await crypto.encryptNote(key, uid, sessionId, puff, note)
  const open = (event: EncryptedNote, withKey: NoteKey = key) =>
    crypto.decryptNote(withKey, uid, sessionId, puff, event)
  for (const event of [
    { ...encrypted, id: 'other' },
    { ...encrypted, at: note.at + 1 },
    { ...encrypted, groupId: undefined },
    { ...encrypted, groupId: 'other' },
  ]) {
    await assert.rejects(open(event))
  }
  await assert.rejects(crypto.decryptNote(key, 'other', sessionId, puff, encrypted))
  await assert.rejects(crypto.decryptNote(key, uid, 'other', puff, encrypted))
  await assert.rejects(crypto.decryptNote(key, uid, sessionId, puff + 1, encrypted))
  const otherKey = await crypto.deriveNoteKey(uid, password, crypto.generateNoteSalt())
  await assert.rejects(open(encrypted, otherKey))
  const bytes = Buffer.from(encrypted.sealed.data, 'base64')
  bytes[0] ^= 1
  for (const fields of [
    { data: bytes.toString('base64') },
    { iv: '' },
    { iv: 'AAA' },
    { iv: '!'.repeat(16) },
    { keyId: otherKey.keyId },
    { v: 2 as 1 },
  ]) {
    await assert.rejects(open({ ...encrypted, sealed: { ...encrypted.sealed, ...fields } }))
  }
})
