import {
  collection,
  doc,
  documentId,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  startAfter,
  waitForPendingWrites,
  type DocumentData,
  type DocumentReference,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { recordId } from './model'
import { decryptNote, encryptNote, isNoteSalt, type EncryptedNote, type NoteKey } from './noteCrypto'

export interface NotePolicy {
  version: 2
  keyId: string
  salt: string
  status: 'migrating' | 'ready' | 'decrypting'
}

interface DisabledNotePolicy {
  version: 2
  keyId: string
  status: 'off'
}

type Migration = 'migrating' | 'decrypting'

export function isDisabledNotePolicy(data: unknown): data is DisabledNotePolicy {
  const p = data as Partial<DisabledNotePolicy> | null
  return (
    !!p &&
    Object.keys(p).length === 3 &&
    !hasExtraFields(p, ['version', 'keyId', 'status']) &&
    p.version === 2 &&
    p.status === 'off' &&
    typeof p.keyId === 'string' &&
    /^[0-9a-f]{64}$/.test(p.keyId)
  )
}

export function parseNotePolicy(data: unknown): NotePolicy | null {
  if (data === undefined || isDisabledNotePolicy(data)) return null
  const p: Partial<NotePolicy> | null = data
  if (
    !p ||
    Object.keys(p).length !== 4 ||
    hasExtraFields(p, ['version', 'keyId', 'salt', 'status']) ||
    p.version !== 2 ||
    typeof p.keyId !== 'string' ||
    !/^[0-9a-f]{64}$/.test(p.keyId) ||
    !isNoteSalt(p.salt) ||
    (p.status !== 'migrating' && p.status !== 'ready' && p.status !== 'decrypting')
  ) {
    throw new Error('This journal uses an unfamiliar encryption setting. Update Puff Buddy before opening it.')
  }
  return { version: 2, keyId: p.keyId, salt: p.salt, status: p.status }
}

function matchingPolicy(data: unknown, key: NoteKey): NotePolicy {
  const policy = parseNotePolicy(data)
  if (!policy || policy.keyId !== key.keyId) throw new Error('The encryption password does not match this journal.')
  return policy
}

export async function enablePasswordEncryption(
  db: Firestore,
  uid: string,
  key: NoteKey,
  salt: string,
  onRegistered?: () => Promise<void>,
): Promise<void> {
  if (!isNoteSalt(salt)) throw new Error('Invalid encryption salt. Restart password setup.')
  const marker = doc(db, 'users', uid, 'security', 'notes')
  await runTransaction(db, async tx => {
    const data = (await tx.get(marker)).data()
    if (data !== undefined && !isDisabledNotePolicy(data)) {
      const policy = matchingPolicy(data, key)
      if (policy.salt !== salt) throw new Error('Password setup changed on another device. Reopen this journal.')
      if (policy.status === 'decrypting') throw new Error('Finish turning off encryption before setting it up again.')
    } else {
      if (data?.keyId === key.keyId) throw new Error('This encryption setup has ended. Start a new password setup.')
      tx.set(marker, { version: 2, keyId: key.keyId, salt, status: 'migrating' } satisfies NotePolicy)
    }
  })
  // Honor the browser trust choice as soon as the server confirms the key.
  // Migrating an existing journal can take time or be interrupted.
  await onRegistered?.()
  await migrateEncryptedNotes(db, uid, key)
}

function hasExtraFields(value: DocumentData, allowed: string[]) {
  return Object.keys(value).some(k => !allowed.includes(k))
}

// A second browser may have finished the same operation. Every row transaction
// checks its phase so a stale browser cannot rewrite a newer journal generation.
function migrationPending(data: unknown, key: NoteKey, phase: Migration) {
  if (phase === 'decrypting' && isDisabledNotePolicy(data) && data.keyId === key.keyId) return false
  const policy = matchingPolicy(data, key)
  if (policy.status === phase) return true
  if (phase === 'migrating' && policy.status === 'ready') return false
  throw new Error('The encryption setting has changed. Reopen this journal before continuing.')
}

function needsAttention(row: DocumentData, phase: Migration) {
  if (row.deleted === true) return hasExtraFields(row, ['sessionId', 'puff', 'deleted'])
  if (phase === 'decrypting')
    return row.event?.kind === 'note' || (row.event && typeof row.event === 'object' && 'sealed' in row.event)
  return row.event?.kind === 'note' || (row.event && typeof row.event === 'object' && 'text' in row.event)
}

async function migrateEvent(
  db: Firestore,
  uid: string,
  key: NoteKey,
  marker: DocumentReference,
  phase: Migration,
  ref: DocumentReference,
) {
  const migrate = () =>
    runTransaction(db, async tx => {
      if (!migrationPending((await tx.get(marker)).data(), key, phase)) return
      const row = (await tx.get(ref)).data()
      if (!row || !needsAttention(row, phase)) return
      const { sessionId, puff, event } = row
      if (typeof sessionId !== 'string' || !Number.isSafeInteger(puff) || puff <= 0) {
        throw new Error('A journal event has an invalid session or puff. Migration could not finish.')
      }
      if (row.deleted === true) {
        tx.set(ref, { sessionId, puff, deleted: true })
        return
      }
      // Older events predate sessionKey. Read the parent in this transaction
      // so a simultaneous discard or session deletion always wins.
      const canonicalKey = recordId(sessionId)
      let sessionKey = row.sessionKey ?? canonicalKey
      let parent = (await tx.get(doc(db, 'users', uid, 'sessions', sessionKey))).data()
      if (!parent && sessionKey !== canonicalKey) {
        sessionKey = canonicalKey
        parent = (await tx.get(doc(db, 'users', uid, 'sessions', sessionKey))).data()
      }
      if (parent && parent.id !== sessionId)
        throw new Error('A journal event has an invalid parent. Migration could not finish.')
      if (
        !parent ||
        parent.deleted ||
        puff > parent.lastPuff ||
        (parent.puffNumbers && !parent.puffNumbers.includes(puff))
      ) {
        tx.delete(ref)
        return
      }
      let updatedEvent
      if (phase === 'decrypting') {
        if (event.kind !== 'note' || ('sealed' in event && 'text' in event)) {
          throw new Error('A note has conflicting data. Its original content has been kept.')
        }
        if (!('sealed' in event) && typeof event.text === 'string') return
        if (!event.sealed) throw new Error('A journal note could not be decrypted. Its original content has been kept.')
        try {
          updatedEvent = await decryptNote(key, uid, sessionId, puff, event as EncryptedNote)
        } catch {
          throw new Error('A journal note could not be decrypted. Its encrypted contents have been kept.')
        }
      } else if (event.kind === 'note' && typeof event.text === 'string') {
        updatedEvent = await encryptNote(key, uid, sessionId, puff, event)
      } else if (event.kind === 'note' && event.sealed) {
        // Another device or a previous attempt may already own this edit.
        // Verify its authenticated contents without changing its ciphertext.
        const { id, kind, at, groupId } = await decryptNote(key, uid, sessionId, puff, event as EncryptedNote)
        if (
          row.sessionKey === sessionKey &&
          row.deleted === false &&
          !hasExtraFields(row, ['sessionId', 'sessionKey', 'puff', 'deleted', 'event']) &&
          !hasExtraFields(event, ['id', 'kind', 'at', 'groupId', 'sealed']) &&
          !hasExtraFields(event.sealed, ['v', 'keyId', 'iv', 'data'])
        )
          return
        const { v, keyId, iv, data } = event.sealed
        updatedEvent = { id, kind, at, ...(groupId === undefined ? {} : { groupId }), sealed: { v, keyId, iv, data } }
      } else if (event.kind === 'mood') {
        // Old rules allowed a stray text field alongside mood data.
        const { id, at, kind, emoji, label, groupId } = event
        updatedEvent = { id, at, kind, emoji, label, ...(groupId === undefined ? {} : { groupId }) }
      } else {
        throw new Error('A journal event could not be encrypted. Its original content has been kept.')
      }
      tx.set(ref, {
        sessionId,
        sessionKey,
        puff,
        deleted: false,
        event: updatedEvent,
        ...(phase === 'decrypting' ? { decryptedFromIv: event.sealed.iv } : {}),
      })
    })
  try {
    await migrate()
  } catch (error) {
    // Rules can observe a concurrent session/puff deletion before the SDK
    // sees a version conflict. Re-read once so the deletion takes precedence.
    if ((error as { code?: string }).code !== 'permission-denied') throw error
    await migrate()
  }
}

export async function migrateEncryptedNotes(db: Firestore, uid: string, key: NoteKey): Promise<void> {
  const marker = doc(db, 'users', uid, 'security', 'notes')
  // Read the committed policy directly. The active settings listener may still
  // report a missing document immediately after the enrollment transaction.
  const pending = await runTransaction(db, async tx =>
    migrationPending((await tx.get(marker)).data(), key, 'migrating'),
  )
  if (pending) await migrateJournal(db, uid, key, marker, 'migrating')
}

export async function disablePasswordEncryption(
  db: Firestore,
  uid: string,
  key: NoteKey,
  onStarted?: () => Promise<void>,
): Promise<void> {
  const marker = doc(db, 'users', uid, 'security', 'notes')
  const pending = await runTransaction(db, async tx => {
    const data = (await tx.get(marker)).data()
    if (isDisabledNotePolicy(data) && data.keyId === key.keyId) return false
    const policy = matchingPolicy(data, key)
    if (policy.status === 'migrating') throw new Error('Finish encrypting your journal before turning encryption off.')
    if (policy.status === 'ready') tx.update(marker, { status: 'decrypting' })
    return true
  })
  if (pending) {
    await onStarted?.()
    await migrateJournal(db, uid, key, marker, 'decrypting')
  }
}

async function migrateJournal(db: Firestore, uid: string, key: NoteKey, marker: DocumentReference, phase: Migration) {
  // The phase bars new notes in the old format before this scan begins.
  // Use a separate query for each direction, so a decryption scan cannot
  // attach to a delayed forward-migration listener from before the transition.
  const events = collection(db, 'users', uid, 'events')
  const pageSize = phase === 'decrypting' ? 32 : 64
  let after: QueryDocumentSnapshot | undefined
  do {
    const source = query(events, orderBy(documentId()), ...(after ? [startAfter(after)] : []), limit(pageSize))
    let page = await getDocsFromServer(source)
    while (page.metadata.hasPendingWrites) {
      await waitForPendingWrites(db)
      page = await getDocsFromServer(source)
    }
    const affected = page.docs.filter(row => needsAttention(row.data(), phase))
    for (let i = 0; i < affected.length; i += 4) {
      const results = await Promise.allSettled(
        affected.slice(i, i + 4).map(row => migrateEvent(db, uid, key, marker, phase, row.ref)),
      )
      for (const result of results) if (result.status === 'rejected') throw result.reason
    }
    after = page.size === pageSize ? page.docs[page.size - 1] : undefined
  } while (after)

  await runTransaction(db, async tx => {
    if (!migrationPending((await tx.get(marker)).data(), key, phase)) return
    if (phase === 'decrypting')
      tx.set(marker, { version: 2, keyId: key.keyId, status: 'off' } satisfies DisabledNotePolicy)
    else tx.update(marker, { status: 'ready' })
  })
}
