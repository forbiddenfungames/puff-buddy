import {
  getDocsFromServer,
  query,
  runTransaction,
  waitForPendingWrites,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Transaction,
} from 'firebase/firestore'
import { lastPuffNumber } from '../sessionPuffs'
import { endTimeError } from '../sessionTiming'
import type { Session } from '../types'
import { purgeChildren } from './cleanup'
import type { EventStore } from './eventStore'
import { parent, type JournalRefs } from './journalRefs'
import { currentPuff } from './model'
import { readActiveId, readPuff, savedPuff, savedSession } from './records'

export type OfflineSessionResult = 'active' | 'finished' | 'filed' | 'deleted' | 'changed'

/** Starts, ends and edits sessions. Each step is one transaction that first checks what other devices did. */
export class SessionLifecycle {
  constructor(
    private refs: JournalRefs,
    private events: EventStore,
  ) {}

  private async current(tx: Transaction, expectedId: string, expectedPuff?: number) {
    const [state, session] = await Promise.all([tx.get(this.refs.active()), tx.get(this.refs.session(expectedId))])
    const s = savedSession(session)
    if (readActiveId(state) !== expectedId || !s || s.deleted || s.endedAt !== null)
      throw new Error('This session changed on another device. Wait for sync, then try again.')
    if (expectedPuff !== undefined && currentPuff(s) !== expectedPuff)
      throw new Error('Another device already started the next puff. Your session will update automatically.')
    return s
  }

  private async editPuffList<T>(edit: (tx: Transaction) => Promise<T>) {
    // Rules can reject the stale retained list before Firestore reports the
    // transaction conflict. Re-read it once to merge simultaneous changes.
    try {
      return await runTransaction(this.refs.db, edit)
    } catch (error) {
      if ((error as { code?: string })?.code !== 'permission-denied') throw error
      return runTransaction(this.refs.db, edit)
    }
  }

  private writeFirstPuff(
    writer: { set(ref: DocumentReference, data: DocumentData): void },
    session: Session,
    endedAt: number | null,
  ) {
    const { puffs, ...s } = session
    writer.set(this.refs.session(s.id), { ...s, endedAt, lastPuff: 1, deleted: false })
    writer.set(this.refs.puff(s.id, 1), { ...parent(s.id), n: 1, startedAt: puffs[0].startedAt, endedAt })
  }

  stageOfflineStart(session: Session) {
    // Queue the parent and puff before any events; only reconciliation sets the
    // shared pointer. The caller stages a freshly generated local ID exactly once.
    const batch = writeBatch(this.refs.db)
    this.writeFirstPuff(batch, session, null)
    return batch.commit()
  }

  async reconcileOfflineSession(session: Session, origin: 'local' | 'cloud'): Promise<OfflineSessionResult> {
    // Let previously submitted notes finish encryption and reach the SDK
    // before waiting for its pending writes and checking the server timestamps.
    await this.events.dispatched()
    await waitForPendingWrites(this.refs.db)
    const { id, endedAt } = session
    const expected = session.puffs[session.puffs.length - 1]
    let latestEvent = 0
    const events = await getDocsFromServer(query(this.refs.group('events'), where('sessionId', '==', id)))
    for (const row of events.docs) {
      const at: unknown = row.get('event.at')
      if (!row.get('deleted') && typeof at === 'number') latestEvent = Math.max(latestEvent, at)
    }

    return runTransaction(this.refs.db, async tx => {
      const [state, record, puff] = await Promise.all([
        tx.get(this.refs.active()),
        tx.get(this.refs.session(id)),
        tx.get(this.refs.puff(id, expected.n)),
      ])
      const activeId = readActiveId(state)
      const saved = savedSession(record)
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
          readPuff(puff.data())?.startedAt !== expected.startedAt)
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
        tx.update(this.refs.puff(id, expected.n), { ...parent(id), endedAt: finish })
        tx.update(this.refs.session(id), { endedAt: finish })
      }
      if (finish === null && activeId === null) tx.set(this.refs.active(), { sessionId: id })
      if (finish !== null && activeId === id) tx.set(this.refs.active(), { sessionId: null })
      if (adjustedEnd) return 'changed'
      if (fileConflict) return 'filed'
      return finish === null ? 'active' : 'finished'
    })
  }

  async start(session: Session) {
    await runTransaction(this.refs.db, async tx => {
      const state = await tx.get(this.refs.active())
      if (readActiveId(state) !== null)
        throw new Error('You already have an active session on another device. Open Live to continue it.')
      this.writeFirstPuff(tx, session, null)
      tx.set(this.refs.active(), { sessionId: session.id })
    })
  }

  async another(id: string, expectedPuff: number, now: number, expectedNext?: number) {
    await this.editPuffList(async tx => {
      const s = await this.current(tx, id, expectedPuff)
      if (expectedNext !== undefined && s.lastPuff + 1 !== expectedNext)
        throw new Error('Another device changed the puff list. Wait for sync, then try again.')
      tx.update(this.refs.puff(id, currentPuff(s)), { ...parent(id), endedAt: now })
      tx.set(this.refs.puff(id, s.lastPuff + 1), { ...parent(id), n: s.lastPuff + 1, startedAt: now, endedAt: null })
      tx.update(this.refs.session(id), {
        lastPuff: s.lastPuff + 1,
        ...(s.puffNumbers ? { puffNumbers: [...s.puffNumbers, s.lastPuff + 1] } : {}),
      })
    })
  }

  async finish(id: string, expectedPuff: number, endedAt: number) {
    await runTransaction(this.refs.db, async tx => {
      const s = await this.current(tx, id, expectedPuff)
      const puff = savedPuff(await tx.get(this.refs.puff(id, currentPuff(s))))
      const error = endTimeError(endedAt, Math.max(s.startedAt, puff.startedAt), Date.now())
      if (error) throw new Error(error)
      tx.update(this.refs.puff(id, currentPuff(s)), { ...parent(id), endedAt })
      tx.update(this.refs.session(id), { endedAt })
      tx.set(this.refs.active(), { sessionId: null })
    })
  }

  async resume(id: string) {
    await runTransaction(this.refs.db, async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.refs.active()), tx.get(this.refs.session(id))])
      if (readActiveId(state) !== null) throw new Error('Finish your active session before resuming another one.')
      const s = savedSession(snapshot)
      if (!s || s.deleted) throw new Error('This session was deleted on another device.')
      const last = currentPuff(s)
      const reopened = { endedAt: null, lifecycleRevision: (s.lifecycleRevision ?? 0) + 1 }
      if (last) {
        tx.update(this.refs.session(id), reopened)
        tx.update(this.refs.puff(id, last), { ...parent(id), endedAt: null })
      } else {
        const n = s.lastPuff + 1
        tx.update(this.refs.session(id), { ...reopened, lastPuff: n, puffNumbers: [n] })
        tx.set(this.refs.puff(id, n), { ...parent(id), n, startedAt: Date.now(), endedAt: null })
      }
      tx.set(this.refs.active(), { sessionId: id })
    })
  }

  async removePuffs(id: string, numbers: number[]) {
    const removed = await this.editPuffList(async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.refs.active()), tx.get(this.refs.session(id))])
      const s = savedSession(snapshot)
      if (!s || s.deleted) throw new Error('This session was deleted on another device.')
      if (readActiveId(state) === id || s.endedAt === null)
        throw new Error('This session is active on another device. End it before editing it.')
      const removed = new Set(numbers.filter(n => n > 0 && n <= s.lastPuff))
      const retained = s.puffNumbers ?? Array.from({ length: s.lastPuff }, (_, i) => i + 1)
      // Keep stable identities so late offline notes and stale imports cannot
      // attach to a different puff or restore a puff removed by an edit.
      tx.update(this.refs.session(id), { puffNumbers: retained.filter(n => !removed.has(n)) })
      return removed
    })
    if (removed.size) await purgeChildren(this.refs, id, removed)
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
        tx.update(this.refs.puff(id, puffNumbers[puffNumbers.length - 1]), { ...parent(id), endedAt: null })
      }
      // The retained list also excludes late offline notes and stale imports.
      tx.update(this.refs.session(id), { puffNumbers })
    })
    await purgeChildren(this.refs, id, new Set([n]))
  }

  async removeSession(id: string) {
    const sealed = await runTransaction(this.refs.db, async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.refs.active()), tx.get(this.refs.session(id))])
      if (!snapshot.exists()) return false
      if (readActiveId(state) === id)
        throw new Error('This session is active on another device. End it before deleting it.')
      // A tombstone prevents a stale device or repeated import from restoring it.
      tx.set(this.refs.session(id), { id, deleted: true })
      return true
    })
    if (sealed) await purgeChildren(this.refs, id)
  }
}
