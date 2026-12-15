import type { PuffEvent } from '../types'

type Note = Extract<PuffEvent, { kind: 'note' }>
type NoteMetadata = Omit<Note, 'text'>

export interface NoteKey {
  key: CryptoKey
  keyId: string
}

export interface EncryptedNote extends NoteMetadata {
  sealed: { v: 1; keyId: string; iv: string; data: string }
}

const utf8 = new TextEncoder()

export function generateNoteSalt(): string {
  return base64(crypto.getRandomValues(new Uint8Array(16)))
}

export function isNoteSalt(value: unknown): value is string {
  // The final sextet of a padded 16-byte value has four zero bits.
  return typeof value === 'string' && value.length === 24 && /^[A-Za-z0-9+/]{21}[AQgw]==$/.test(value)
}

function normalizedNotePassword(password: string): string {
  const normalized = password.normalize('NFC')
  if (!normalized.trim()) throw new Error('Enter a journal password that contains more than whitespace.')
  if (/[\uD800-\uDFFF]/u.test(normalized)) throw new Error('The journal password contains invalid Unicode text.')
  const length = Array.from(normalized).length
  if (length < 15 || length > 1024) throw new Error('Use a journal password between 15 and 1024 characters.')
  return normalized
}

export function validateNotePassword(password: string): void {
  normalizedNotePassword(password)
}

export async function deriveNoteKey(uid: string, password: string, salt: string): Promise<NoteKey> {
  if (!isNoteSalt(salt)) throw new Error('Invalid journal password salt.')
  const input = utf8.encode(normalizedNotePassword(password))
  const passwordKey = await crypto.subtle.importKey('raw', input, 'PBKDF2', false, ['deriveBits'])
  input.fill(0)
  const seed = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      iterations: 600_000,
      salt: fromBase64(salt),
    },
    passwordKey,
    256,
  )
  const material = await crypto.subtle.importKey('raw', seed, 'HKDF', false, ['deriveKey', 'deriveBits'])
  new Uint8Array(seed).fill(0)
  // The public ID and the nonextractable encryption key are independent HKDF outputs.
  const hkdf = {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: utf8.encode(JSON.stringify(['puff-buddy:notes:password:v2', uid])),
  }
  const [key, id] = await Promise.all([
    crypto.subtle.deriveKey(
      { ...hkdf, info: utf8.encode('puff-buddy:notes:aes-gcm:v2') },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    ),
    crypto.subtle.deriveBits({ ...hkdf, info: utf8.encode('puff-buddy:notes:key-id:v2') }, material, 256),
  ])
  return { key, keyId: Array.from(new Uint8Array(id), byte => byte.toString(16).padStart(2, '0')).join('') }
}

function base64(bytes: Uint8Array): string {
  // Keep the argument list bounded and split on 3-byte boundaries so only the last chunk has padding.
  const chunkSize = 3 * 4096
  let encoded = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(i, i + chunkSize)))
  }
  return encoded
}

function fromBase64(encoded: string) {
  const binary = atob(encoded)
  if (btoa(binary) !== encoded) throw new Error('Invalid encrypted note encoding.')
  return Uint8Array.from(binary, char => char.charCodeAt(0))
}

// Exactly two bytes per JS code unit keeps even maximum-length imports within a Firestore document.
function encodeNoteText(text: string): ArrayBuffer {
  const bytes = new ArrayBuffer(text.length * 2)
  const view = new DataView(bytes)
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true)
  return bytes
}

function decodeNoteText(bytes: ArrayBuffer): string {
  if (bytes.byteLength % 2 !== 0) throw new Error('Invalid encrypted note text.')
  const view = new DataView(bytes)
  const chunk = new Uint16Array(Math.min(bytes.byteLength / 2, 8192))
  let text = ''
  for (let offset = 0; offset < bytes.byteLength; offset += chunk.length * 2) {
    const count = Math.min(chunk.length, (bytes.byteLength - offset) / 2)
    for (let i = 0; i < count; i++) chunk[i] = view.getUint16(offset + i * 2, true)
    text += String.fromCharCode(...chunk.subarray(0, count))
  }
  return text
}

function noteMetadata({ kind, id, at, groupId }: NoteMetadata): NoteMetadata {
  if (
    kind !== 'note' ||
    typeof id !== 'string' ||
    !Number.isFinite(at) ||
    (groupId !== undefined && typeof groupId !== 'string')
  )
    throw new Error('Invalid note metadata.')
  return { kind, id, at, ...(groupId === undefined ? {} : { groupId }) }
}

function context(uid: string, sessionId: string, puff: number, event: NoteMetadata) {
  return utf8.encode(
    JSON.stringify(['puff-buddy:notes:v1', uid, sessionId, puff, event.id, event.at, event.groupId ?? null]),
  )
}

export async function encryptNote(
  key: NoteKey,
  uid: string,
  sessionId: string,
  puff: number,
  event: Note,
): Promise<EncryptedNote> {
  const metadata = noteMetadata(event)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: context(uid, sessionId, puff, metadata),
      tagLength: 128,
    },
    key.key,
    encodeNoteText(event.text),
  )
  return { ...metadata, sealed: { v: 1, keyId: key.keyId, iv: base64(iv), data: base64(new Uint8Array(data)) } }
}

export async function decryptNote(
  key: NoteKey,
  uid: string,
  sessionId: string,
  puff: number,
  event: EncryptedNote,
): Promise<Note> {
  const metadata = noteMetadata(event)
  const { sealed } = event
  if (sealed.v !== 1 || sealed.keyId !== key.keyId) throw new Error('This key cannot open the encrypted note.')
  const iv = fromBase64(sealed.iv)
  if (iv.length !== 12) throw new Error('Invalid encrypted note IV.')
  const bytes = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: context(uid, sessionId, puff, metadata),
      tagLength: 128,
    },
    key.key,
    fromBase64(sealed.data),
  )
  return { ...metadata, text: decodeNoteText(bytes) }
}
