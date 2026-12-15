import type { PuffEvent, Session, Store } from '../types'

export interface SessionRecord extends Omit<Session, 'puffs' | 'endedAt'> {
  endedAt: number | null
  lastPuff: number
  /** Retained puff identities after editing; lastPuff remains the allocation counter. */
  puffNumbers?: number[]
  deleted: false
}
export interface SessionTombstone {
  id: string
  deleted: true
}

export interface PuffRecord {
  sessionId: string
  sessionKey?: string // Absent on legacy documents.
  n: number
  startedAt: number
  endedAt: number | null
}

export type EventRecord<Event = PuffEvent> = {
  sessionId: string
  sessionKey?: string
  puff: number
} & ({ deleted: false; event: Event } | { deleted: true; event?: Event })

export interface ActiveRecord {
  sessionId: string | null
}

/** The newest retained puff, or 0 when an edit removed them all. */
export const currentPuff = (s: SessionRecord) =>
  s.puffNumbers ? (s.puffNumbers[s.puffNumbers.length - 1] ?? 0) : s.lastPuff

export const emptyStore = (): Store => ({ version: 1, active: null, sessions: [] })

// Encode imported IDs too: Firestore document IDs cannot contain slashes.
export const recordId = (...parts: (string | number)[]) => encodeURIComponent(JSON.stringify(parts))

export function assembleStore(
  sessions: (SessionRecord | SessionTombstone)[],
  puffs: PuffRecord[],
  events: EventRecord[],
  active: ActiveRecord,
): Store {
  const store = emptyStore()
  const eventMap = new Map<string, PuffEvent[]>()
  for (const e of events) {
    if (e.deleted) continue
    const key = recordId(e.sessionId, e.puff)
    const list = eventMap.get(key) ?? []
    list.push(e.event)
    eventMap.set(key, list)
  }
  const puffMap = new Map<string, PuffRecord[]>()
  for (const p of puffs) {
    const list = puffMap.get(p.sessionId) ?? []
    list.push(p)
    puffMap.set(p.sessionId, list)
  }
  for (const s of sessions) {
    if (s.deleted) continue
    const retained = s.puffNumbers ? new Set(s.puffNumbers) : null
    const rows = (puffMap.get(s.id) ?? []).filter(p => !retained || retained.has(p.n)).sort((a, b) => a.n - b.n)
    // The separate listeners can briefly arrive out of order.
    if (rows.length !== (retained?.size ?? s.lastPuff)) continue
    const session: Session = {
      id: s.id,
      date: s.date,
      strain: s.strain,
      grams: s.grams,
      startedAt: s.startedAt,
      ...(s.lifecycleRevision === undefined ? {} : { lifecycleRevision: s.lifecycleRevision }),
      ...(s.lastPuff > (rows[rows.length - 1]?.n ?? 0) ? { lastPuff: s.lastPuff } : {}),
      ...(s.endedAt === null ? {} : { endedAt: s.endedAt }),
      puffs: rows.map(p => ({
        n: p.n,
        startedAt: p.startedAt,
        ...(p.endedAt === null ? {} : { endedAt: p.endedAt }),
        events: (eventMap.get(recordId(s.id, p.n)) ?? []).sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)),
      })),
    }
    if (s.id === active.sessionId && s.endedAt === null) store.active = session
    else if (s.endedAt !== null) store.sessions.push(session)
  }
  store.sessions.sort((a, b) => b.startedAt - a.startedAt || a.id.localeCompare(b.id))
  return store
}
