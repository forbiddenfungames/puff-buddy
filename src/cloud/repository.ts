import {
  collection, doc, getDoc, getDocs, onSnapshot, onSnapshotsInSync, runTransaction, setDoc,
  type Firestore, type Transaction,
} from 'firebase/firestore'
import { closeSession, isSession, type ImportedData } from '../dataio'
import { endTimeError } from '../sessionTiming'
import { lastPuffNumber } from '../sessionPuffs'
import type { PuffEvent, Session, Store } from '../types'
import { assembleStore, recordId, type ActiveRecord, type EventRecord, type PuffRecord, type SessionRecord } from './model'

export interface CloudSnapshot { store: Store; pending: boolean; cached: boolean }

const currentPuff = (s: SessionRecord) => s.puffNumbers ? (s.puffNumbers[s.puffNumbers.length - 1] ?? 0) : s.lastPuff

/** Each event has its own document, so offline edits cannot replace other events. */
export class SessionRepository {
  constructor(private db: Firestore, private userId: string) {}

  private group(name: string) { return collection(this.db, 'users', this.userId, name) }
  private session(id: string) { return doc(this.group('sessions'), recordId(id)) }
  private puff(id: string, n: number) { return doc(this.group('puffs'), recordId(id, n)) }
  private event(id: string, n: number, eventId: string) { return doc(this.group('events'), recordId(id, n, eventId)) }
  private active() { return doc(this.group('state'), 'active') }

  subscribe(next: (snapshot: CloudSnapshot) => void, error: (e: Error) => void) {
    const data: Record<string, unknown[]> = {}
    const metadata = new Map<string, { pending: boolean; cached: boolean }>()
    const stop = ['sessions', 'puffs', 'events', 'state'].map(name => onSnapshot(
      this.group(name), { includeMetadataChanges: true }, snapshot => {
        data[name] = snapshot.docs.map(d => d.data())
        metadata.set(name, { pending: snapshot.metadata.hasPendingWrites, cached: snapshot.metadata.fromCache })
      }, error,
    ))
    // Publish after all affected listeners have processed a change. This avoids
    // unmounting the live form (and losing its draft note) between puff snapshots.
    stop.push(onSnapshotsInSync(this.db, () => {
      if (metadata.size !== 4) return
      next({
        store: assembleStore(data.sessions as SessionRecord[], data.puffs as PuffRecord[], data.events as EventRecord[], (data.state[0] as ActiveRecord) ?? { sessionId: null }),
        pending: [...metadata.values()].some(m => m.pending),
        cached: [...metadata.values()].some(m => m.cached),
      })
    }))
    return () => stop.forEach(unsubscribe => unsubscribe())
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

  async start(session: Session) {
    await runTransaction(this.db, async tx => {
      const state = await tx.get(this.active())
      if (state.data()?.sessionId) throw new Error('You already have an active session on another device. Open Live to continue it.')
      const { puffs, ...s } = session
      tx.set(this.session(s.id), { ...s, endedAt: null, lastPuff: 1, deleted: false })
      tx.set(this.puff(s.id, 1), { sessionId: s.id, n: 1, startedAt: puffs[0].startedAt, endedAt: null })
      tx.set(this.active(), { sessionId: s.id })
    })
  }

  async another(id: string, expectedPuff: number, now: number) {
    await runTransaction(this.db, async tx => {
      const s = await this.current(tx, id, expectedPuff)
      tx.update(this.puff(id, currentPuff(s)), { endedAt: now })
      tx.set(this.puff(id, s.lastPuff + 1), { sessionId: id, n: s.lastPuff + 1, startedAt: now, endedAt: null })
      tx.update(this.session(id), { lastPuff: s.lastPuff + 1, ...(s.puffNumbers ? { puffNumbers: [...s.puffNumbers, s.lastPuff + 1] } : {}) })
    })
  }

  async finish(id: string, expectedPuff: number, endedAt: number) {
    await runTransaction(this.db, async tx => {
      const s = await this.current(tx, id, expectedPuff)
      const puff = await tx.get(this.puff(id, currentPuff(s)))
      const error = endTimeError(endedAt, Math.max(s.startedAt, puff.data()!.startedAt), Date.now())
      if (error) throw new Error(error)
      tx.update(this.puff(id, currentPuff(s)), { endedAt })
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
      if (last) {
        tx.update(this.session(id), { endedAt: null })
        tx.update(this.puff(id, last), { endedAt: null })
      } else {
        const n = s.lastPuff + 1
        tx.update(this.session(id), { endedAt: null, lastPuff: n, puffNumbers: [n] })
        tx.set(this.puff(id, n), { sessionId: id, n, startedAt: Date.now(), endedAt: null })
      }
      tx.set(this.active(), { sessionId: id })
    })
  }

  async removePuffs(id: string, numbers: number[]) {
    await runTransaction(this.db, async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.active()), tx.get(this.session(id))])
      const s = snapshot.data() as SessionRecord | undefined
      if (!s || s.deleted) throw new Error('This session was deleted on another device.')
      if (state.data()?.sessionId === id || s.endedAt === null)
        throw new Error('This session is active on another device. End it before editing it.')
      const removed = new Set(numbers)
      const retained = s.puffNumbers ?? Array.from({ length: s.lastPuff }, (_, i) => i + 1)
      // Keep stable identities so late offline notes and stale imports cannot
      // attach to a different puff or restore a puff removed by an edit.
      tx.update(this.session(id), { puffNumbers: retained.filter(n => !removed.has(n)) })
    })
  }

  async discardPuff(id: string, n: number) {
    await runTransaction(this.db, async tx => {
      const s = await this.current(tx, id)
      const retained = s.puffNumbers ?? Array.from({ length: s.lastPuff }, (_, i) => i + 1)
      if (!retained.includes(n)) throw new Error('This puff has already been discarded.')
      if (retained.length === 1) throw new Error('Keep at least one puff in an active session. Finish the session to delete it from History.')
      const puffNumbers = retained.filter(number => number !== n)
      if (currentPuff(s) === n) {
        tx.update(this.puff(id, puffNumbers[puffNumbers.length - 1]), { endedAt: null })
      }
      // The retained list also excludes late offline notes and stale imports.
      tx.update(this.session(id), { puffNumbers })
    })
  }

  async removeSession(id: string) {
    await runTransaction(this.db, async tx => {
      const [state, snapshot] = await Promise.all([tx.get(this.active()), tx.get(this.session(id))])
      if (!snapshot.exists()) return
      if (state.data()?.sessionId === id)
        throw new Error('This session is active on another device. End it before deleting it.')
      // A tombstone prevents a stale device or repeated import from restoring it.
      tx.update(this.session(id), { deleted: true })
    })
  }

  addEvent(id: string, puff: number, event: PuffEvent) {
    return setDoc(this.event(id, puff, event.id), { sessionId: id, puff, event, deleted: false } satisfies EventRecord)
  }

  removeEvent(id: string, puff: number, eventId: string) {
    return setDoc(this.event(id, puff, eventId), { deleted: true }, { merge: true })
  }

  /** Retry-safe migration. Existing lifecycle state and deleted records always win. */
  async importData(data: ImportedData, keepActive: boolean) {
    if (!data.sessions.every(isSession) || (data.active !== null && !isSession(data.active)))
      throw new Error('Device data contains an invalid session. Your original copy has been kept for recovery.')
    let added = 0, skipped = 0, closedActive = false
    const unique = new Map(data.sessions.map(s => [s.id, { session: closeSession(s), active: false }]))
    if (data.active) unique.set(data.active.id, { session: data.active, active: keepActive })
    for (const entry of unique.values()) {
      let { session: original, active } = entry
      const existingSession = (await getDoc(this.session(original.id))).data() as SessionRecord | undefined
      if (existingSession && !existingSession.deleted) {
        const existingPuffs = await Promise.all(original.puffs.map(p => getDoc(this.puff(original.id, p.n))))
        const diverged = original.puffs.some(p => p.n > existingSession.lastPuff) || existingPuffs.some((p, i) => p.exists() && p.data().startedAt !== original.puffs[i].startedAt)
        if (diverged) {
          // Older device-only copies can have different puff timelines for the same ID.
          // Preserve that timeline in history instead of silently dropping/reassigning puffs.
          const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([original.id, original.puffs.map(p => p.startedAt)])))
          const suffix = Array.from(new Uint8Array(digest)).map(n => n.toString(16).padStart(2, '0')).join('')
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
          tx.set(this.session(session.id), { ...rest, endedAt: useActive ? null : session.endedAt, lastPuff: lastPuffNumber(session), puffNumbers: puffs.map(p => p.n), deleted: false })
          if (useActive) tx.set(this.active(), { sessionId: session.id })
        }
        return { added: !old, closed: active && !useActive && !old, deleted: false }
      })
      if (result.deleted) { skipped++; continue }
      // Import records individually to avoid Firestore's transaction/document-size limits.
      // Missing records are filled on retry; existing events and tombstones are untouched.
      for (const p of original.puffs) {
        await runTransaction(this.db, async tx => {
          const [existing, session] = await Promise.all([tx.get(this.puff(original.id, p.n)), tx.get(this.session(original.id))])
          const s = session.data() as SessionRecord
          if (s.deleted || p.n > s.lastPuff || (s.puffNumbers && !s.puffNumbers.includes(p.n)) || existing.exists()) return
          tx.set(this.puff(original.id, p.n), {
            sessionId: original.id, n: p.n, startedAt: p.startedAt,
            endedAt: s.endedAt === null && p.n === currentPuff(s) ? null : (p.endedAt ?? s.endedAt ?? p.startedAt),
          })
        })
        for (const event of p.events) {
          await runTransaction(this.db, async tx => {
            const [existing, session] = await Promise.all([tx.get(this.event(original.id, p.n, event.id)), tx.get(this.session(original.id))])
            const s = session.data() as SessionRecord
            if (s.deleted || p.n > s.lastPuff || (s.puffNumbers && !s.puffNumbers.includes(p.n)) || existing.exists()) return
            tx.set(this.event(original.id, p.n, event.id), { sessionId: original.id, puff: p.n, event, deleted: false })
          })
        }
      }
      if (result.added) added++; else skipped++
      closedActive ||= result.closed
    }
    return { added, skipped, closedActive: closedActive || (!!data.active && !keepActive) }
  }

  // Useful for exports and integration tests; the app uses live subscriptions.
  async read(): Promise<Store> {
    const rows = await Promise.all(['sessions', 'puffs', 'events', 'state'].map(name => getDocs(this.group(name))))
    return assembleStore(rows[0].docs.map(d => d.data() as SessionRecord), rows[1].docs.map(d => d.data() as PuffRecord), rows[2].docs.map(d => d.data() as EventRecord), (rows[3].docs[0]?.data() as ActiveRecord) ?? { sessionId: null })
  }
}
