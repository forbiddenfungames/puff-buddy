import {
  onSnapshot,
  onSnapshotsInSync,
  query,
  where,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore'
import type { Store } from '../types'
import { cleanupDeletedData } from './cleanup'
import type { EventStore } from './eventStore'
import { collections, type JournalRefs } from './journalRefs'
import { recordId, type EventRecord } from './model'
import { JournalReader, readActiveId, type Damage, type DamagedEvent } from './records'

export interface CloudSnapshot {
  store: Store
  pending: boolean
  cached: boolean
  incomplete?: true
  /** Present when some records could not be read and were left out. */
  damage?: Damage
}
export type JournalScope = 'all' | 'active' | { sessionId: string; localActive?: boolean }

interface SessionWatch {
  session?: DocumentSnapshot
  puffs?: QuerySnapshot
  events?: { records: (EventRecord | DamagedEvent)[]; metadata: QuerySnapshot['metadata'] }
  stop: (() => void)[]
}

type EnqueueSnapshot = (work: () => void | Promise<void>) => void

/** Follows the whole journal, or only the running session and one opened from History. */
export function subscribeJournal(
  refs: JournalRefs,
  eventStore: EventStore,
  next: (snapshot: CloudSnapshot) => void,
  error: (e: Error) => void,
  scope: JournalScope,
) {
  // Keep Firestore's ordering across asynchronous decryption, including its
  // in-sync notifications. The optimistic queue observes each local write,
  // acknowledgement and rollback in the same order as the SDK.
  let stopped = false
  let tail = Promise.resolve()
  const stop = () => {
    if (!stopped) {
      stopped = true
      unsubscribe()
    }
  }
  const fail = (e: Error) => {
    if (!stopped) {
      stop()
      error(e)
    }
  }
  const enqueue: EnqueueSnapshot = work => {
    tail = tail
      .then(() => {
        if (!stopped) return work()
      })
      .catch(fail)
  }
  const unsubscribe =
    scope === 'all'
      ? subscribeAll(refs, eventStore, next, fail, enqueue)
      : subscribeSessions(refs, eventStore, next, fail, enqueue, typeof scope === 'object' ? scope : undefined)
  return stop
}

function subscribeAll(
  refs: JournalRefs,
  eventStore: EventStore,
  next: (snapshot: CloudSnapshot) => void,
  error: (e: Error) => void,
  enqueue: EnqueueSnapshot,
) {
  const rows = new Map<string, QueryDocumentSnapshot[]>()
  let events: (EventRecord | DamagedEvent)[] = []
  let cleaned = false
  const metadata = new Map<string, { pending: boolean; cached: boolean }>()
  const readEvents = eventStore.reader()
  const stop = collections.map(name =>
    onSnapshot(
      refs.group(name),
      { includeMetadataChanges: true },
      snapshot =>
        enqueue(async () => {
          rows.set(name, snapshot.docs)
          if (name === 'events') events = await readEvents(snapshot)
          metadata.set(name, { pending: snapshot.metadata.hasPendingWrites, cached: snapshot.metadata.fromCache })
        }),
      error,
    ),
  )
  // Publish after all affected listeners have processed a change. This avoids
  // unmounting the live form (and losing its draft note) between puff snapshots.
  stop.push(
    onSnapshotsInSync(refs.db, () =>
      enqueue(() => {
        if (metadata.size !== collections.length) return
        const pending = [...metadata.values()].some(m => m.pending)
        const cached = [...metadata.values()].some(m => m.cached)
        if (!cleaned && !pending && !cached) {
          cleaned = true
          void cleanupDeletedData(refs, new Map(rows)).catch(error)
        }
        const reader = new JournalReader()
        rows.get('sessions')!.forEach(row => reader.addSession(row))
        reader.addPuffs(rows.get('puffs')!)
        reader.addEvents(events)
        next({
          ...reader.read(readActiveId(rows.get('state')![0])),
          pending,
          cached,
        })
      }),
    ),
  )
  return () => stop.forEach(unsubscribe => unsubscribe())
}

function subscribeSessions(
  refs: JournalRefs,
  eventStore: EventStore,
  next: (snapshot: CloudSnapshot) => void,
  error: (e: Error) => void,
  enqueue: EnqueueSnapshot,
  detailScope?: { sessionId: string; localActive?: boolean },
) {
  const detailId = detailScope?.sessionId
  const watches = new Map<string, SessionWatch>()
  const options = { includeMetadataChanges: true }
  let state: DocumentSnapshot | undefined
  let lastActive: string | null = null
  let changed = false

  const releaseUnused = (activeId: string | null, finishingId: string | null) => {
    for (const [id, rows] of watches) {
      if (id === activeId || id === detailId || id === finishingId) continue
      rows.stop.forEach(stop => stop())
      watches.delete(id)
    }
  }

  const watch = (id: string) => {
    if (watches.has(id)) return
    const rows: SessionWatch = { stop: [] }
    watches.set(id, rows)
    rows.stop.push(
      onSnapshot(
        refs.session(id),
        options,
        snapshot =>
          enqueue(() => {
            rows.session = snapshot
            changed = true
          }),
        error,
      ),
    )
    const readEvents = eventStore.reader()
    rows.stop.push(
      onSnapshot(
        query(refs.group('puffs'), where('sessionId', '==', id)),
        options,
        snapshot =>
          enqueue(() => {
            rows.puffs = snapshot
            changed = true
          }),
        error,
      ),
    )
    rows.stop.push(
      onSnapshot(
        query(refs.group('events'), where('sessionId', '==', id)),
        options,
        snapshot =>
          enqueue(async () => {
            rows.events = { records: await readEvents(snapshot), metadata: snapshot.metadata }
            changed = true
          }),
        error,
      ),
    )
  }

  if (detailId !== undefined) watch(detailId)
  const stopState = onSnapshot(
    refs.active(),
    options,
    snapshot =>
      enqueue(() => {
        state = snapshot
        const activeId = readActiveId(snapshot)
        if (activeId !== null) watch(activeId)
        // The pointer can change again before an intermediate session finishes loading.
        releaseUnused(activeId, lastActive)
        changed = true
      }),
    error,
  )

  const stopSync = onSnapshotsInSync(refs.db, () =>
    enqueue(() => {
      if (!changed || !state) return
      const activeId = readActiveId(state)
      const reader = new JournalReader()
      const metadata = [state.metadata]
      for (const rows of watches.values()) {
        if (!rows.session || !rows.puffs || !rows.events) return
        if (rows.session.exists()) reader.addSession(rows.session)
        reader.addPuffs(rows.puffs.docs)
        reader.addEvents(rows.events.records)
        metadata.push(rows.session.metadata, rows.puffs.metadata, rows.events.metadata)
      }
      const detail = detailId === undefined ? undefined : watches.get(detailId)?.session
      // This device can use the staged session before the shared pointer is claimed.
      const visibleActive =
        detailScope?.localActive && detail?.exists() && detail.get('endedAt') === null
          ? detailScope.sessionId
          : activeId
      const { store, damage } = reader.read(visibleActive)
      const cached = metadata.some(m => m.fromCache)
      const pending = metadata.some(m => m.hasPendingWrites)
      // The finish transaction updates the pointer, session, and final puff.
      // Publish its completed session once so queued edits can observe the commit.
      const retiring = lastActive !== null && lastActive !== activeId ? watches.get(lastActive) : undefined
      const previous = retiring?.session?.data()
      // More data will not complete a damaged session, so never wait for one.
      const damaged = (id: string) => !!damage?.sessions.includes(recordId(id))
      const missingFinished = (id: string) => !damaged(id) && !store.sessions.some(s => s.id === id)
      if (
        (visibleActive !== null && !store.active && !damaged(visibleActive)) ||
        (detail && !detail.exists() && detail.metadata.fromCache) ||
        (detail?.exists() && !detail.get('deleted') && detail.get('endedAt') !== null && missingFinished(detailId!)) ||
        (previous && !previous.deleted && missingFinished(lastActive!))
      ) {
        // A preview can cache the parent without its children. Tell the UI it
        // needs a connection, but keep listening and withhold confirmation of edits.
        if (cached) {
          changed = false
          next({ store, damage, pending, cached, incomplete: true })
        }
        return
      }
      if (retiring?.events?.metadata.hasPendingWrites) return
      releaseUnused(activeId, null)
      lastActive = activeId
      changed = false
      next({ store, damage, pending, cached })
    }),
  )
  return () => {
    stopSync()
    stopState()
    for (const rows of watches.values()) rows.stop.forEach(stop => stop())
  }
}
