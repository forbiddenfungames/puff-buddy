import type { DocumentSnapshot, QueryDocumentSnapshot } from 'firebase/firestore'
import { TYPE_LABEL, type PuffEvent, type SessionStrain, type Store } from '../types'
import {
  assembleStore,
  recordId,
  type EventRecord,
  type PuffRecord,
  type SessionRecord,
  type SessionTombstone,
} from './model'
import type { EncryptedNote } from './noteCrypto'

/*
 * Firestore returns whatever was stored, and the security rules do not check
 * every field. These readers reject only what the app could not use, so an
 * unusual but readable record from an older version still opens.
 */

export type StoredSession = SessionRecord | SessionTombstone
export type StoredEvent = PuffEvent | EncryptedNote
export interface DamagedEvent {
  damaged: true
  sessionId?: string
  puff?: number
}

/** Records that could not be read. They stay in the account untouched. */
export interface Damage {
  /** Document IDs, so the same session reported by two queries counts once. */
  sessions: string[]
  entries: number
}

type Fields = Record<string, unknown>
const isFields = (value: unknown): value is Fields => !!value && typeof value === 'object' && !Array.isArray(value)
const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(new Date(value).getTime())
const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const isPuffNumber = (value: unknown): value is number => isCount(value) && value > 0

function readStrain(value: unknown): SessionStrain | null {
  if (!isFields(value) || typeof value.name !== 'string') return null
  const known = typeof value.type === 'string' && Object.prototype.hasOwnProperty.call(TYPE_LABEL, value.type)
  return {
    name: value.name,
    type: known ? (value.type as SessionStrain['type']) : 'unknown',
    ...(typeof value.custom === 'boolean' ? { custom: value.custom } : {}),
  }
}

/** Null means the record is damaged. */
export function readSession(data: unknown): StoredSession | null {
  if (!isFields(data) || typeof data.id !== 'string') return null
  if (data.deleted) return { id: data.id, deleted: true }
  const { id, date, grams, startedAt, endedAt, lastPuff, puffNumbers, lifecycleRevision } = data
  const strain = readStrain(data.strain)
  if (
    !strain ||
    typeof date !== 'string' ||
    typeof grams !== 'number' ||
    !Number.isFinite(grams) ||
    !isTime(startedAt) ||
    (endedAt !== null && !isTime(endedAt)) ||
    !isCount(lastPuff) ||
    (puffNumbers !== undefined && !(Array.isArray(puffNumbers) && puffNumbers.every(isPuffNumber))) ||
    (lifecycleRevision !== undefined && !isCount(lifecycleRevision))
  )
    return null
  return {
    id,
    date,
    strain,
    grams,
    startedAt,
    endedAt,
    lastPuff,
    ...(puffNumbers === undefined ? {} : { puffNumbers }),
    ...(lifecycleRevision === undefined ? {} : { lifecycleRevision }),
    deleted: false,
  }
}

export function readPuff(data: unknown): PuffRecord | null {
  if (!isFields(data)) return null
  const { sessionId, n, startedAt, endedAt } = data
  if (typeof sessionId !== 'string' || !isPuffNumber(n) || !isTime(startedAt) || (endedAt !== null && !isTime(endedAt)))
    return null
  return { sessionId, n, startedAt, endedAt }
}

export function readEvent(data: unknown): EventRecord<StoredEvent> | DamagedEvent {
  const { sessionId, puff, deleted, event } = isFields(data) ? data : {}
  if (typeof sessionId !== 'string') return { damaged: true }
  if (!isPuffNumber(puff)) return { damaged: true, sessionId }
  if (deleted) return { deleted: true, sessionId, puff }
  const usable =
    isFields(event) &&
    typeof event.id === 'string' &&
    isTime(event.at) &&
    (event.groupId === undefined || typeof event.groupId === 'string') &&
    (event.kind === 'mood'
      ? typeof event.emoji === 'string' && typeof event.label === 'string'
      : event.kind === 'note' && ('sealed' in event ? isFields(event.sealed) : typeof event.text === 'string'))
  if (!usable) return { damaged: true, sessionId, puff }
  return { deleted: false, sessionId, puff, event: event as unknown as StoredEvent }
}

export function readActiveId(snapshot: DocumentSnapshot | undefined): string | null {
  const id: unknown = snapshot?.data()?.sessionId
  return typeof id === 'string' ? id : null
}

const damagedMessage = 'This session has damaged data in your account, so it can’t be changed.'

/** For transactions: a session that cannot be read must not be written either. */
export function savedSession(snapshot: DocumentSnapshot): StoredSession | undefined {
  if (!snapshot.exists()) return undefined
  const session = readSession(snapshot.data())
  if (!session) throw new Error(damagedMessage)
  return session
}

export function savedPuff(snapshot: DocumentSnapshot): PuffRecord {
  const puff = readPuff(snapshot.data())
  if (!puff) throw new Error(damagedMessage)
  return puff
}

/** Collections that did not change keep their rows, so only new rows are read again. */
function oncePerRow<T>(read: (data: unknown) => T) {
  const results = new WeakMap<DocumentSnapshot, { value: T }>()
  return (row: DocumentSnapshot): T => {
    let result = results.get(row)
    if (!result) results.set(row, (result = { value: read(row.data()) }))
    return result.value
  }
}
const sessionFrom = oncePerRow(readSession)
const puffFrom = oncePerRow(readPuff)

/** Builds the journal from one set of documents and reports what had to be left out. */
export class JournalReader {
  private sessions: StoredSession[] = []
  private puffs: PuffRecord[] = []
  private events: EventRecord[] = []
  private damagedSessions = new Set<string>()
  private damagedPuffs = new Set<string>()
  private damagedEvents: DamagedEvent[] = []

  addSession(row: DocumentSnapshot) {
    const session = sessionFrom(row)
    if (session) this.sessions.push(session)
    else this.damagedSessions.add(row.id)
  }

  addPuffs(rows: QueryDocumentSnapshot[]) {
    for (const row of rows) {
      const puff = puffFrom(row)
      if (puff) {
        this.puffs.push(puff)
        continue
      }
      const owner: unknown = row.get('sessionId')
      if (typeof owner === 'string') this.damagedPuffs.add(owner)
    }
  }

  addEvents(records: (EventRecord | DamagedEvent)[]) {
    for (const record of records) {
      if ('damaged' in record) this.damagedEvents.push(record)
      else this.events.push(record)
    }
  }

  read(activeId: string | null): { store: Store; damage?: Damage } {
    const store = assembleStore(this.sessions, this.puffs, this.events, { sessionId: activeId })
    const shown = new Map([...store.sessions, ...(store.active ? [store.active] : [])].map(s => [s.id, s]))
    const sessions = new Set(this.damagedSessions)
    // A session with an unreadable puff is left out whole. If it is complete
    // without that puff, an edit had already removed it.
    for (const { id, deleted } of this.sessions) {
      if (!deleted && this.damagedPuffs.has(id) && !shown.has(id)) sessions.add(recordId(id))
    }
    const entries = this.damagedEvents.filter(({ sessionId, puff }) => {
      if (sessionId === undefined) return true
      const session = shown.get(sessionId)
      return !!session && (puff === undefined || session.puffs.some(p => p.n === puff))
    }).length
    return { store, ...(sessions.size || entries ? { damage: { sessions: [...sessions], entries } } : {}) }
  }
}

/** Tells the user what is missing from the journal, or returns an empty string. */
export function damageMessage({ sessions, entries }: Damage): string {
  const parts = [
    ...(sessions.length ? [`${sessions.length} session${sessions.length === 1 ? '' : 's'}`] : []),
    ...(entries ? [`${entries} ${entries === 1 ? 'entry' : 'entries'}`] : []),
  ]
  if (!parts.length) return ''
  const one = sessions.length + entries === 1
  return `${parts.join(' and ')} in your account ${one ? 'has' : 'have'} damaged data and can’t be shown or exported. Nothing was deleted.`
}
