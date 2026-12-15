import {
  deleteDoc,
  doc,
  getDocsFromServer,
  limit,
  query,
  runTransaction,
  startAfter,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore'
import { collections, type JournalRefs } from './journalRefs'
import { readSession, type StoredSession } from './records'

/** Rows read or changed in one round trip, below Firestore's limit of 500 writes per batch. */
const pageSize = 200

// The parent has already been sealed against late writes. Always read the
// server, never a possibly incomplete offline cache, before claiming erasure.
async function purge(refs: JournalRefs, name: string, id?: string, removed?: Set<number>) {
  let cursor: QueryDocumentSnapshot | undefined
  do {
    const page = await getDocsFromServer(
      query(
        refs.group(name),
        ...(id === undefined ? [] : [where('sessionId', '==', id)]),
        ...(cursor ? [startAfter(cursor)] : []),
        limit(pageSize),
      ),
    )
    const batch = writeBatch(refs.db)
    let changed = false
    for (const row of page.docs) {
      if (removed && !removed.has(row.get(name === 'puffs' ? 'n' : 'puff') as number)) continue
      batch.delete(row.ref)
      changed = true
    }
    if (changed) await batch.commit()
    cursor = page.size === pageSize ? page.docs[page.size - 1] : undefined
  } while (cursor)
}

export async function purgeChildren(refs: JournalRefs, id: string, removed?: Set<number>) {
  await purge(refs, 'events', id, removed)
  await purge(refs, 'puffs', id, removed)
}

export async function eraseAccountData(refs: JournalRefs) {
  // Keep only this UID marker. Other tabs can retain a valid token even
  // after Auth deletion. Repeating this write and every batch is safe.
  // Starting deletion must require a live connection. A queued marker
  // must never activate on a later sign-in after the user has left.
  await runTransaction(refs.db, async tx => {
    tx.set(doc(refs.db, 'erasedAccounts', refs.userId), { erased: true })
  })
  for (const name of collections) await purge(refs, name)
  await deleteDoc(doc(refs.group('security'), 'notes'))
}

// Use only the first complete, acknowledged subscription. This avoids
// another history read on every login and resumes interrupted purges.
export async function cleanupDeletedData(refs: JournalRefs, rows: Map<string, QueryDocumentSnapshot[]>) {
  const parents = new Map<string, StoredSession>()
  let batch = writeBatch(refs.db),
    writes = 0
  for (const name of ['sessions', 'puffs', 'events']) {
    for (const row of rows.get(name)!) {
      const data = row.data()
      if (name === 'sessions') {
        // The contents of a damaged session are kept in case it can be repaired.
        const s = readSession(data)
        if (s) parents.set(s.id, s)
        if (!s?.deleted || Object.keys(data).length === 2) continue
        batch.set(row.ref, s)
      } else {
        const s = parents.get(data.sessionId as string)
        const n: unknown = name === 'events' ? data.puff : data.n
        const removed = (retained: number[], last: number) =>
          typeof n === 'number' && n <= last && !retained.includes(n)
        if (s && (s.deleted || (s.puffNumbers && removed(s.puffNumbers, s.lastPuff)))) {
          batch.delete(row.ref)
        } else if (name === 'events' && data.deleted && data.event) {
          batch.set(row.ref, { sessionId: data.sessionId as unknown, puff: n, deleted: true })
        } else continue
      }
      if (++writes === pageSize) {
        await batch.commit()
        batch = writeBatch(refs.db)
        writes = 0
      }
    }
  }
  if (writes) await batch.commit()
}
