import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  onSnapshotsInSync,
  orderBy,
  query,
  runTransaction,
  setDoc,
  startAfter,
  waitForPendingWrites,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Firestore,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
  type Transaction,
} from 'firebase/firestore'
import { closeSession, isSession, type ImportedData } from '../dataio'
import { endTimeError } from '../sessionTiming'
import { lastPuffNumber } from '../sessionPuffs'
import type { PuffEvent, Session, SessionSummary, Store } from '../types'
import {
  assembleStore,
  recordId,
  type ActiveRecord,
  type EventRecord,
  type PuffRecord,
  type SessionRecord,
} from './model'
import { decryptNote, encryptNote, type EncryptedNote, type NoteKey } from './noteCrypto'

export interface CloudSnapshot {
  store: Store
  pending: boolean
  cached: boolean
  incomplete?: true
}
export type JournalScope = 'all' | 'active' | { sessionId: string; localActive?: boolean }
type OfflineSessionResult = 'active' | 'finished' | 'filed' | 'deleted' | 'changed'

export interface HistoryPage {
  sessions: SessionSummary[]
  hasMore: boolean
  cached: boolean
  loading: boolean
}

interface HistoryQuery {
  after?: QueryDocumentSnapshot
  size: number
  snapshot?: QuerySnapshot
  stop: () => void
}

interface SessionWatch {
  session?: DocumentSnapshot
  puffs?: QuerySnapshot
  events?: { records: EventRecord[]; metadata: QuerySnapshot['metadata'] }
  stop: (() => void)[]
}

type StoredEvent = PuffEvent | EncryptedNote
type EnqueueSnapshot = (work: () => void | Promise<void>) => void

const currentPuff = (s: SessionRecord) => (s.puffNumbers ? (s.puffNumbers[s.puffNumbers.length - 1] ?? 0) : s.lastPuff)
const collections = ['sessions', 'puffs', 'events', 'state']
const pageSize = 200
const parent = (sessionId: string) => ({ sessionId, sessionKey: recordId(sessionId) })

/** Each event has its own document, so offline edits cannot replace other events. */
export class SessionRepository {
  constructor(
    private db: Firestore,
    private userId: string,
    private noteKey?: NoteKey,
  ) {}
  private preparingEvents = new Map<string, Promise<void>>()

  private group(name: string) {
    return collection(this.db, 'users', this.userId, name)
  }
  private session(id: string) {
    return doc(this.group('sessions'), recordId(id))
  }
  private puff(id: string, n: number) {
    return doc(this.group('puffs'), recordId(id, n))
  }
  private event(id: string, n: number, eventId: string) {
    return doc(this.group('events'), recordId(id, n, eventId))
  }
  private active() {
    return doc(this.group('state'), 'active')
  }

  private storedEvent(id: string, puff: number, event: PuffEvent) {
    const record = (event: StoredEvent): EventRecord<StoredEvent> => ({ ...parent(id), puff, event, deleted: false })
    if (event.kind === 'note' && this.noteKey)
      return encryptNote(this.noteKey, this.userId, id, puff, event).then(record)
    return record(event)
  }

  private async openEvent(row: QueryDocumentSnapshot): Promise<EventRecord> {
    const { deleted, sessionId, puff, event } = row.data() as EventRecord<StoredEvent>
    if (deleted) return { deleted: true, sessionId, puff }
    if ('sealed' in event) {
      if (!this.noteKey) throw new Error('Unlock your encrypted notes with your notes password.')
      return {
        deleted: false,
        sessionId,
        puff,
        event: await decryptNote(this.noteKey, this.userId, sessionId, puff, event),
      }
    }
    if (event.kind === 'note' && typeof event.text !== 'string') throw new Error('Unable to read the stored note.')
    return { deleted: false, sessionId, puff, event }
  }

  // Keep decrypted notes only in this listener's memory. Metadata-only changes
  // and edits to other events do not need to decrypt the full journal again.
  private eventReader() {
    const records = new Map<string, EventRecord>()
    return async (snapshot: QuerySnapshot) => {
      await Promise.all(
        snapshot.docChanges().map(async change => {
          if (change.type === 'removed') records.delete(change.doc.id)
          else records.set(change.doc.id, await this.openEvent(change.doc))
        }),
      )
      return [...records.values()]
    }
  }

  subscribeHistory(next: (page: HistoryPage) => void, error: (e: Error) => void) {
    const pageSize = 20
    const pages: HistoryQuery[] = []
    let wanted = pageSize,
      changed = false,
      stopped = false
    let current: HistoryPage = { sessions: [], hasMore: false, cached: true, loading: true }
    let stopSync = () => {}
    const discardFrom = (index: number) => pages.splice(index).forEach(page => page.stop())
    const stop = () => {
      stopped = true
      stopSync()
      discardFrom(0)
    }
    const watch = (size: number, after?: QueryDocumentSnapshot) => {
      // Snapshot cursors use the document ID to break startedAt ties, even
      // for imported sessions whose IDs contain punctuation or slashes.
      const source = query(
        this.group('sessions'),
        orderBy('startedAt', 'desc'),
        ...(after ? [startAfter(after)] : []),
        limit(size),
      )
      const page: HistoryQuery = {
        size,
        after,
        stop: onSnapshot(
          source,
          { includeMetadataChanges: true },
          snapshot => {
            page.snapshot = snapshot
            changed = true
          },
          e => {
            if (!stopped) {
              stop()
              error(e)
            }
          },
        ),
      }
      pages.push(page)
    }

    const publish = () => {
      if (stopped) return
      const sessions: SessionSummary[] = []
      let cached = false
      for (const [index, page] of pages.entries()) {
        if (!page.snapshot) break
        cached ||= page.snapshot.metadata.fromCache
        for (const row of page.snapshot.docs) {
          const s = row.data() as SessionRecord
          if (!s.deleted && s.endedAt != null)
            sessions.push({
              id: s.id,
              date: s.date,
              strain: s.strain,
              grams: s.grams,
              startedAt: s.startedAt,
              endedAt: s.endedAt,
              puffCount: s.puffNumbers?.length ?? s.lastPuff,
            })
        }
        if (sessions.length > wanted || page.snapshot.size < page.size) {
          discardFrom(index + 1)
          current = { sessions: sessions.slice(0, wanted), hasMore: sessions.length > wanted, cached, loading: false }
          next(current)
          return
        }
        const cursor = page.snapshot.docs[page.snapshot.size - 1]
        const after = pages[index + 1]?.after
        if (after?.id === cursor.id && after.get('startedAt') === cursor.get('startedAt')) continue
        // A remote insert, edit or deletion can move a page boundary. Keep
        // the unaffected prefix and reopen only the suffix after its new cursor.
        discardFrom(index + 1)
        const remaining = wanted + 1 - sessions.length
        // Read a few at a time even when only the lookahead row is missing:
        // older tombstones can otherwise cost a round trip for each skipped row.
        watch(Math.max(4, Math.min(remaining, pageSize)), cursor)
        break
      }
      // Keep scroll position and a contiguous list while an older page loads.
      // The first page may need extra parents to skip legacy tombstones.
      current = { ...current, loading: true }
      next(current)
    }

    watch(pageSize + 1)
    stopSync = onSnapshotsInSync(this.db, () => {
      if (changed) {
        changed = false
        publish()
      }
    })
    return {
      stop,
      loadMore: () => {
        if (stopped || current.loading || !current.hasMore) return
        wanted += pageSize
        publish()
      },
    }
  }

  // The parent has already been sealed against late writes. Always read the
  // server, never a possibly incomplete offline cache, before claiming erasure.
  private async purge(name: string, id?: string, removed?: Set<number>) {
    let cursor: QueryDocumentSnapshot | undefined
    do {
      const page = await getDocsFromServer(
        query(
          this.group(name),
          ...(id === undefined ? [] : [where('sessionId', '==', id)]),
          ...(cursor ? [startAfter(cursor)] : []),
          limit(pageSize),
        ),
      )
      const batch = writeBatch(this.db)
      let changed = false
      for (const row of page.docs) {
        if (removed && !removed.has(row.get(name === 'puffs' ? 'n' : 'puff'))) continue
        batch.delete(row.ref)
        changed = true
      }
      if (changed) await batch.commit()
      cursor = page.size === pageSize ? page.docs[page.size - 1] : undefined
    } while (cursor)
  }

  private async purgeChildren(id: string, removed?: Set<number>) {
    await this.purge('events', id, removed)
    await this.purge('puffs', id, removed)
  }

  async eraseAccountData() {
    // Keep only this UID marker. Other tabs can retain a valid token even
    // after Auth deletion. Repeating this write and every batch is safe.
    // Starting deletion must require a live connection. A queued marker
    // must never activate on a later sign-in after the user has left.
    await runTransaction(this.db, async tx => {
      tx.set(doc(this.db, 'erasedAccounts', this.userId), { erased: true })
    })
    for (const name of collections) await this.purge(name)
    await deleteDoc(doc(this.group('security'), 'notes'))
  }

  // Use only the first complete, acknowledged subscription. This avoids
  // another history read on every login and resumes interrupted purges.
  private async cleanupDeletedData(rows: Map<string, QueryDocumentSnapshot[]>) {
    const parents = new Map<string, SessionRecord>()
    let batch = writeBatch(this.db),
      writes = 0
    for (const name of ['sessions', 'puffs', 'events']) {
      for (const row of rows.get(name)!) {
        const data = row.data()
        if (name === 'sessions') {
          parents.set(data.id, data as SessionRecord)
          if (!data.deleted || Object.keys(data).length === 2) continue
          batch.set(row.ref, { id: data.id, deleted: true })
        } else {
          const s = parents.get(data.sessionId)
          const n = name === 'events' ? data.puff : data.n
          if (s && (s.deleted || (n <= s.lastPuff && s.puffNumbers && !s.puffNumbers.includes(n)))) {
            batch.delete(row.ref)
          } else if (name === 'events' && data.deleted && data.event) {
            batch.set(row.ref, { sessionId: data.sessionId, puff: n, deleted: true })
          } else continue
        }
        if (++writes === pageSize) {
          await batch.commit()
          batch = writeBatch(this.db)
          writes = 0
        }
      }
    }
    if (writes) await batch.commit()
  }

  subscribe(next: (snapshot: CloudSnapshot) => void, error: (e: Error) => void, scope: JournalScope = 'all') {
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
        ? this.subscribeAll(next, fail, enqueue)
        : this.subscribeSessions(next, fail, enqueue, typeof scope === 'object' ? scope : undefined)
    return stop
  }

  private subscribeAll(next: (snapshot: CloudSnapshot) => void, error: (e: Error) => void, enqueue: EnqueueSnapshot) {
    const data: Record<string, unknown[]> = {}
    let initial: Map<string, QueryDocumentSnapshot[]> | undefined = new Map()
    const metadata = new Map<string, { pending: boolean; cached: boolean }>()
    const readEvents = this.eventReader()
    const stop = collections.map(name =>
      onSnapshot(
        this.group(name),
        { includeMetadataChanges: true },
        snapshot =>
          enqueue(async () => {
            initial?.set(name, snapshot.docs)
            data[name] = name === 'events' ? await readEvents(snapshot) : snapshot.docs.map(d => d.data())
            metadata.set(name, { pending: snapshot.metadata.hasPendingWrites, cached: snapshot.metadata.fromCache })
          }),
        error,
      ),
    )
    // Publish after all affected listeners have processed a change. This avoids
    // unmounting the live form (and losing its draft note) between puff snapshots.
    stop.push(
      onSnapshotsInSync(this.db, () =>
        enqueue(() => {
          if (metadata.size !== collections.length) return
          const pending = [...metadata.values()].some(m => m.pending)
          const cached = [...metadata.values()].some(m => m.cached)
          if (initial && !pending && !cached) {
            const rows = initial
            initial = undefined
            void this.cleanupDeletedData(rows).catch(error)
          }
          next({
            store: assembleStore(
              data.sessions as SessionRecord[],
              data.puffs as PuffRecord[],
              data.events as EventRecord[],
              (data.state[0] as ActiveRecord) ?? { sessionId: null },
            ),
            pending,
            cached,
          })
        }),
      ),
    )
    return () => stop.forEach(unsubscribe => unsubscribe())
  }

  private subscribeSessions(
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
          this.session(id),
          options,
          snapshot =>
            enqueue(() => {
              rows.session = snapshot
              changed = true
            }),
          error,
        ),
      )
      const readEvents = this.eventReader()
      rows.stop.push(
        onSnapshot(
          query(this.group('puffs'), where('sessionId', '==', id)),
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
          query(this.group('events'), where('sessionId', '==', id)),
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
      this.active(),
      options,
      snapshot =>
        enqueue(() => {
          state = snapshot
          const activeId: string | null = snapshot.data()?.sessionId ?? null
          if (activeId !== null) watch(activeId)
          // The pointer can change again before an intermediate session finishes loading.
          releaseUnused(activeId, lastActive)
          changed = true
        }),
      error,
    )

    const stopSync = onSnapshotsInSync(this.db, () =>
      enqueue(() => {
        if (!changed || !state) return
        const activeId: string | null = state.data()?.sessionId ?? null
        const sessions: SessionRecord[] = [],
          puffs: PuffRecord[] = [],
          events: EventRecord[] = []
        const metadata = [state.metadata]
        for (const rows of watches.values()) {
          if (!rows.session || !rows.puffs || !rows.events) return
          if (rows.session.exists()) sessions.push(rows.session.data() as SessionRecord)
          for (const row of rows.puffs.docs) puffs.push(row.data() as PuffRecord)
          for (const event of rows.events.records) events.push(event)
          metadata.push(rows.session.metadata, rows.puffs.metadata, rows.events.metadata)
        }
        const detail = detailId === undefined ? undefined : watches.get(detailId)?.session
        // This device can use the staged session before the shared pointer is claimed.
        const visibleActive =
          detailScope?.localActive && detail?.exists() && detail.get('endedAt') === null
            ? detailScope.sessionId
            : activeId
        const store = assembleStore(sessions, puffs, events, { sessionId: visibleActive })
        const cached = metadata.some(m => m.fromCache)
        const pending = metadata.some(m => m.hasPendingWrites)
        // The finish transaction updates the pointer, session, and final puff.
        // Publish its completed session once so queued edits can observe the commit.
        const retiring = lastActive !== null && lastActive !== activeId ? watches.get(lastActive) : undefined
        const previous = retiring?.session?.data()
        const missingFinished = (id: string) => !store.sessions.some(s => s.id === id)
        if (
          (visibleActive !== null && !store.active) ||
          (detail && !detail.exists() && detail.metadata.fromCache) ||
          (detail?.exists() &&
            !detail.get('deleted') &&
            detail.get('endedAt') !== null &&
            missingFinished(detail.get('id'))) ||
          (previous && !previous.deleted && missingFinished(previous.id))
        ) {
          // A preview can cache the parent without its children. Tell the UI it
          // needs a connection, but keep listening and withhold confirmation of edits.
          if (cached) {
            changed = false
            next({ store, pending, cached, incomplete: true })
          }
          return
        }
        if (retiring?.events?.metadata.hasPendingWrites) return
        releaseUnused(activeId, null)
        lastActive = activeId
        changed = false
        next({ store, pending, cached })
      }),
    )
    return () => {
      stopSync()
      stopState()
      for (const rows of watches.values()) rows.stop.forEach(stop => stop())
    }
  }

  async customStrains(): Promise<Pick<Session, 'strain'>[]> {
    const snapshot = await getDocs(query(this.group('sessions'), where('strain.custom', '==', true)))
    return snapshot.docs
      .map(row => row.data() as SessionRecord)
      .filter(session => !session.deleted && session.endedAt != null)
      .sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id))
      .map(({ strain }) => ({ strain }))
  }

  private async current(tx: Transaction, expectedId: string, expectedPuff?: number) {
    const [state, session] = await Promise.all([tx.get(this.active()), tx.get(this.session(expectedId))])
    const s = session.data() as SessionRecord | undefined
    if (state.data()?.sessionId !== expectedId || !s || s.deleted || s.endedAt !== null)
      throw new Error('This session changed on another device. Wait for sync, then try again.')
    if (expectedPuff !== undefined && currentPuff(s) !== expectedPuff)
      throw new Error('Another device already started the next puff. Your session will update automatically.')
    return s
  }

  private async editPuffList<T>(edit: (tx: Transaction) => Promise<T>) {
    // Rules can reject the stale retained list before Firestore reports the
    // transaction conflict. Re-read it once to merge simultaneous changes.
    try {
      return await runTransaction(this.db, edit)
    } catch (error) {
      if ((error as { code?: string })?.code !== 'permission-denied') throw error
      return runTransaction(this.db, edit)
    }
  }

  private writeFirstPuff(
    writer: { set(ref: DocumentReference, data: DocumentData): void },
    session: Session,
    endedAt: number | null,
  ) {
    const { puffs, ...s } = session
    writer.set(this.session(s.id), { ...s, endedAt, lastPuff: 1, deleted: false })
    writer.set(this.puff(s.id, 1), { ...parent(s.id), n: 1, startedAt: puffs[0].startedAt, endedAt })
  }

  stageOfflineStart(session: Session) {
    // Queue the parent and puff before any events; only reconciliation sets the
    // shared pointer. The caller stages a freshly generated local ID exactly once.
    const batch = writeBatch(this.db)
    this.writeFirstPuff(batch, session, null)
    return batch.commit()
  }

  async reconcileOfflineSession(session: Session, origin: 'local' | 'cloud'): Promise<OfflineSessionResult> {
    // Let previously submitted notes finish encryption and reach the SDK
    // before waiting for its pending writes and checking the server timestamps.
    await Promise.all(this.preparingEvents.values())
    await waitForPendingWrites(this.db)
    const { id, endedAt } = session
    const expected = session.puffs[session.puffs.length - 1]
    let latestEvent = 0
    const events = await getDocsFromServer(query(this.group('events'), where('sessionId', '==', id)))
    for (const row of events.docs) {
      if (!row.get('deleted')) latestEvent = Math.max(latestEvent, row.get('event.at') ?? 0)
    }

    return runTransaction(this.db, async tx => {
      const [state, record, puff] = await Promise.all([
        tx.get(this.active()),
        tx.get(this.session(id)),
        tx.get(this.puff(id, expected.n)),
      ])
      const activeId: string | null = state.data()?.sessionId ?? null
      const saved = record.data() as SessionRecord | undefined
      if (saved?.deleted || (!saved && origin === 'cloud')) return 'deleted'
      const sameRun = (saved?.lifecycleRevision ?? 0) === (session.lifecycleRevision ?? 0)
      if (saved && saved.endedAt !== null) {
        return endedAt === undefined || (sameRun && endedAt === saved.endedAt) ? 'finished' : 'changed'
      }
      if (
        saved &&
        (!sameRun ||
          currentPuff(saved) !== expected.n ||
          saved.lastPuff !== lastPuffNumber(session) ||
          puff.data()?.startedAt !== expected.startedAt)
      )
        return 'changed'
      if (origin === 'cloud' && activeId !== id) return 'changed'

      const fileConflict = activeId !== null && activeId !== id && endedAt === undefined
      const earliest = Math.max(session.startedAt, expected.startedAt, latestEvent)
      const adjustedEnd = endedAt !== undefined && endedAt < earliest
      // Another device can keep using a synced session. A staged local session,
      // however, has no shared pointer until replay: file it with every event.
      if (adjustedEnd && (origin === 'cloud' || activeId === id)) return 'changed'
      const finish =
        endedAt !== undefined ? Math.max(endedAt, earliest) : fileConflict ? Math.max(Date.now(), earliest) : null
      if (!saved) this.writeFirstPuff(tx, session, finish)
      else if (finish !== null) {
        tx.update(this.puff(id, expected.n), { ...parent(id), endedAt: finish })
        tx.update(this.session(id), { endedAt: finish })
      }
      if (finish === null && activeId === null) tx.set(this.active(), { sessionId: id })
      if (finish !== null && activeId === id) tx.set(this.active(), { sessionId: null })
      if (adjustedEnd) return 'changed'
      if (fileConflict) return 'filed'
      return finish === null ? 'active' : 'finished'
    })
  }

  async start(session: Session) {
    await runTransaction(this.db, async tx => {
      const state = await tx.get(this.active())
      if (state.data()?.sessionId)
        throw new Error('You already have an active session on another device. Open Live to continue it.')
      this.writeFirstPuff(tx, session, null)
      tx.set(this.active(), { sessionId: session.id })
    })
  }

  async another(id: string, expectedPuff: number, now: number, expectedNext?: number) {
    await this.editPuffList(async tx => {
      const s = await this.current(tx, id, expectedPuff)
      if (expectedNext !== undefined && s.lastPuff + 1 !== expectedNext)
        throw new Error('Another device changed the puff list. Wait for sync, then try again.')
      tx.update(this.puff(id, currentPuff(s)), { ...parent(id), endedAt: now })
      tx.set(this.puff(id, s.lastPuff + 1), { ...parent(id), n: s.lastPuff + 1, startedAt: now, endedAt: null })
      tx.update(this.session(id), {
        lastPuff: s.lastPuff + 1,
        ...(s.puffNumbers ? { puffNumbers: [...s.puffNumbers, s.lastPuff + 1] } : {}),
      })
    })
  }

  async finish(id: string, expectedPuff: number, endedAt: number) {
    await runTransaction(this.db, async tx => {
      const s = await this.current(tx, id, expectedPuff)
      const puff = await tx.get(this.puff(id, currentPuff(s)))
      const error = endTimeError(endedAt, Math.max(s.startedAt, puff.data()!.startedAt), Date.now())
      if (error) throw new Error(error)
      tx.update(this.puff(id, currentPuff(s)), { ...parent(id), endedAt })
      tx.update(this.session(id), { endedAt })
      tx.set(this.active(), { sessionId: null })
    })
  }

  async resume(id: string) {
    await runTransaction(this.db, async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.active()), tx.get(this.session(id))])
      if (state.data()?.sessionId) throw new Error('Finish your active session before resuming another one.')
      const s = snapshot.data() as SessionRecord | undefined
      if (!s || s.deleted) throw new Error('This session was deleted on another device.')
      const last = currentPuff(s)
      const reopened = { endedAt: null, lifecycleRevision: (s.lifecycleRevision ?? 0) + 1 }
      if (last) {
        tx.update(this.session(id), reopened)
        tx.update(this.puff(id, last), { ...parent(id), endedAt: null })
      } else {
        const n = s.lastPuff + 1
        tx.update(this.session(id), { ...reopened, lastPuff: n, puffNumbers: [n] })
        tx.set(this.puff(id, n), { ...parent(id), n, startedAt: Date.now(), endedAt: null })
      }
      tx.set(this.active(), { sessionId: id })
    })
  }

  async removePuffs(id: string, numbers: number[]) {
    const removed = await this.editPuffList(async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.active()), tx.get(this.session(id))])
      const s = snapshot.data() as SessionRecord | undefined
      if (!s || s.deleted) throw new Error('This session was deleted on another device.')
      if (state.data()?.sessionId === id || s.endedAt === null)
        throw new Error('This session is active on another device. End it before editing it.')
      const removed = new Set(numbers.filter(n => n > 0 && n <= s.lastPuff))
      const retained = s.puffNumbers ?? Array.from({ length: s.lastPuff }, (_, i) => i + 1)
      // Keep stable identities so late offline notes and stale imports cannot
      // attach to a different puff or restore a puff removed by an edit.
      tx.update(this.session(id), { puffNumbers: retained.filter(n => !removed.has(n)) })
      return removed
    })
    if (removed.size) await this.purgeChildren(id, removed)
  }

  async discardPuff(id: string, n: number) {
    await this.editPuffList(async tx => {
      const s = await this.current(tx, id)
      const retained = s.puffNumbers ?? Array.from({ length: s.lastPuff }, (_, i) => i + 1)
      if (!retained.includes(n)) throw new Error('This puff has already been discarded.')
      if (retained.length === 1)
        throw new Error('Keep at least one puff in an active session. Finish the session to delete it from History.')
      const puffNumbers = retained.filter(number => number !== n)
      if (currentPuff(s) === n) {
        tx.update(this.puff(id, puffNumbers[puffNumbers.length - 1]), { ...parent(id), endedAt: null })
      }
      // The retained list also excludes late offline notes and stale imports.
      tx.update(this.session(id), { puffNumbers })
    })
    await this.purgeChildren(id, new Set([n]))
  }

  async removeSession(id: string) {
    const sealed = await runTransaction(this.db, async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.active()), tx.get(this.session(id))])
      if (!snapshot.exists()) return false
      if (state.data()?.sessionId === id)
        throw new Error('This session is active on another device. End it before deleting it.')
      // A tombstone prevents a stale device or repeated import from restoring it.
      tx.set(this.session(id), { id, deleted: true })
      return true
    })
    if (sealed) await this.purgeChildren(id)
  }

  private writeEvent(
    id: string,
    puff: number,
    eventId: string,
    data: EventRecord<StoredEvent> | Promise<EventRecord<StoredEvent>>,
  ) {
    const ref = this.event(id, puff, eventId)
    const prior = this.preparingEvents.get(ref.id)
    if (!prior && !(data instanceof Promise)) return setDoc(ref, data)
    // Keep an immediate edit or deletion behind encryption of the same event.
    // Only wait for dispatch to the SDK; offline writes need no server response here.
    const dispatch = Promise.all([prior, data]).then(([, record]) => ({ saved: setDoc(ref, record) }))
    const queued = dispatch.then(
      () => {},
      () => {},
    )
    this.preparingEvents.set(ref.id, queued)
    void queued.then(() => {
      if (this.preparingEvents.get(ref.id) === queued) this.preparingEvents.delete(ref.id)
    })
    return dispatch.then(({ saved }) => saved)
  }

  addEvent(id: string, puff: number, event: PuffEvent) {
    return this.writeEvent(id, puff, event.id, this.storedEvent(id, puff, event))
  }

  removeEvent(id: string, puff: number, eventId: string) {
    return this.writeEvent(id, puff, eventId, { sessionId: id, puff, deleted: true })
  }

  /** Retry-safe migration. Existing lifecycle state and deleted records always win. */
  async importData(data: ImportedData, keepActive: boolean) {
    if (!data.sessions.every(isSession) || (data.active !== null && !isSession(data.active)))
      throw new Error('Device data contains an invalid session. Your original copy has been kept for recovery.')
    let added = 0,
      skipped = 0,
      closedActive = false
    const unique = new Map(data.sessions.map(s => [s.id, { session: closeSession(s), active: false }]))
    if (data.active) unique.set(data.active.id, { session: data.active, active: keepActive })
    for (const entry of unique.values()) {
      let { session: original, active } = entry
      const existingSession = (await getDoc(this.session(original.id))).data() as SessionRecord | undefined
      if (existingSession && !existingSession.deleted) {
        const existingPuffs = await Promise.all(original.puffs.map(p => getDoc(this.puff(original.id, p.n))))
        const diverged =
          original.puffs.some(p => p.n > existingSession.lastPuff) ||
          existingPuffs.some((p, i) => p.exists() && p.data().startedAt !== original.puffs[i].startedAt)
        if (diverged) {
          // Older device-only copies can have different puff timelines for the same ID.
          // Preserve that timeline in history instead of silently dropping/reassigning puffs.
          const digest = await crypto.subtle.digest(
            'SHA-256',
            new TextEncoder().encode(JSON.stringify([original.id, original.puffs.map(p => p.startedAt)])),
          )
          const suffix = Array.from(new Uint8Array(digest))
            .map(n => n.toString(16).padStart(2, '0'))
            .join('')
          original = closeSession({ ...original, id: `recovered-${suffix}` })
          if (active) closedActive = true
          active = false
        }
      }
      const result = await runTransaction(this.db, async tx => {
        const [state, existing] = await Promise.all([tx.get(this.active()), tx.get(this.session(original.id))])
        const old = existing.data() as SessionRecord | undefined
        if (old?.deleted) return { added: false, closed: false, deleted: true }
        const useActive = active && !state.data()?.sessionId && !old
        const session = useActive ? original : closeSession(original)
        const { puffs, ...rest } = session
        if (!old) {
          tx.set(this.session(session.id), {
            ...rest,
            endedAt: useActive ? null : session.endedAt,
            lastPuff: lastPuffNumber(session),
            puffNumbers: puffs.map(p => p.n),
            deleted: false,
          })
          if (useActive) tx.set(this.active(), { sessionId: session.id })
        }
        return { added: !old, closed: active && !useActive && !old, deleted: false }
      })
      if (result.deleted) {
        skipped++
        continue
      }
      // Import records individually to avoid Firestore's transaction/document-size limits.
      // Missing records are filled on retry; existing events and tombstones are untouched.
      for (const p of original.puffs) {
        await runTransaction(this.db, async tx => {
          const [existing, session] = await Promise.all([
            tx.get(this.puff(original.id, p.n)),
            tx.get(this.session(original.id)),
          ])
          const s = session.data() as SessionRecord
          if (s.deleted || p.n > s.lastPuff || (s.puffNumbers && !s.puffNumbers.includes(p.n)) || existing.exists())
            return
          tx.set(this.puff(original.id, p.n), {
            ...parent(original.id),
            n: p.n,
            startedAt: p.startedAt,
            endedAt: s.endedAt === null && p.n === currentPuff(s) ? null : (p.endedAt ?? s.endedAt ?? p.startedAt),
          })
        })
        for (const event of p.events) {
          await runTransaction(this.db, async tx => {
            const [existing, session] = await Promise.all([
              tx.get(this.event(original.id, p.n, event.id)),
              tx.get(this.session(original.id)),
            ])
            const s = session.data() as SessionRecord
            if (s.deleted || p.n > s.lastPuff || (s.puffNumbers && !s.puffNumbers.includes(p.n)) || existing.exists())
              return
            tx.set(this.event(original.id, p.n, event.id), await this.storedEvent(original.id, p.n, event))
          })
        }
      }
      if (result.added) added++
      else skipped++
      closedActive ||= result.closed
    }
    return { added, skipped, closedActive: closedActive || (!!data.active && !keepActive) }
  }

  // Useful for exports and integration tests; the app uses live subscriptions.
  async read(): Promise<Store> {
    const [sessions, puffs, events, state] = await Promise.all(collections.map(name => getDocs(this.group(name))))
    return assembleStore(
      sessions.docs.map(d => d.data() as SessionRecord),
      puffs.docs.map(d => d.data() as PuffRecord),
      await Promise.all(events.docs.map(row => this.openEvent(row))),
      (state.docs[0]?.data() as ActiveRecord) ?? { sessionId: null },
    )
  }
}
