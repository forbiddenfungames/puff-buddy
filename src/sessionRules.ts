/**
 * What each journal action does to the data. The guest store applies these
 * changes once. The cloud queue may apply them again over a newer server
 * snapshot, so each names the puff it targets and tolerates being repeated.
 */
import type { ImportedData } from './dataio'
import { discardSessionPuff, lastPuffNumber } from './sessionPuffs'
import { endTimeError, latestActivityAt } from './sessionTiming'
import type { PuffEvent, Session, SessionStrain, Store } from './types'
import { uid } from './uid'

export interface StartInput {
  date: string
  strain: SessionStrain
  grams: number
}

interface ImportResult {
  added: number
  skipped: number
  closedActive: boolean
}

/** Implemented by the guest store and the cloud store. */
export interface JournalActions {
  /** False when a session is already running or could not be saved. */
  startSession: (input: StartInput) => boolean
  addMood: (emoji: string, label: string, groupId?: string) => void
  addNote: (text: string, groupId?: string) => void
  removeEvent: (id: string) => void
  /** Closes the current puff and opens the next one. */
  anotherPuff: () => void
  /** Ends the session and files it under history. Returns its id. Throws if the end time is not valid. */
  finishSession: (endedAt?: number) => string | null
  /** Reopens a finished session and its last puff. */
  resumeSession: (id: string) => boolean
  removePuffs: (id: string, numbers: number[]) => boolean
  /** Throws if the puff is gone or is the only one left. */
  discardPuff: (n: number) => boolean
  deleteSession: (id: string) => void
  importData: (data: ImportedData) => ImportResult | Promise<ImportResult>
}

// --- New entries --------------------------------------------------------

export function newSession({ date, strain, grams }: StartInput): Session {
  const now = Date.now()
  return { id: uid(), date, strain, grams, startedAt: now, puffs: [{ n: 1, startedAt: now, events: [] }] }
}

export function newMood(emoji: string, label: string, groupId?: string): PuffEvent {
  return { id: uid(), at: Date.now(), kind: 'mood', emoji, label, ...(groupId ? { groupId } : {}) }
}

export function newNote(text: string, groupId?: string): PuffEvent {
  return { id: uid(), at: Date.now(), kind: 'note', text, ...(groupId ? { groupId } : {}) }
}

// --- Changes to one session ---------------------------------------------

export const currentPuffNumber = (session: Session) => session.puffs[session.puffs.length - 1].n

export function withEvent(session: Session, puff: number, event: PuffEvent): Session {
  return {
    ...session,
    puffs: session.puffs.map(p =>
      p.n === puff ? { ...p, events: [...p.events.filter(e => e.id !== event.id), event] } : p,
    ),
  }
}

export function withoutEvent(session: Session, puff: number, eventId: string): Session {
  return {
    ...session,
    puffs: session.puffs.map(p => (p.n === puff ? { ...p, events: p.events.filter(e => e.id !== eventId) } : p)),
  }
}

export interface NextPuff {
  previous: number
  n: number
  at: number
}

export function nextPuff(session: Session): NextPuff {
  return { previous: currentPuffNumber(session), n: lastPuffNumber(session) + 1, at: Date.now() }
}

export function withNextPuff(session: Session, { previous, n, at }: NextPuff): Session {
  return {
    ...session,
    lastPuff: n,
    puffs: [
      ...session.puffs.filter(p => p.n !== n).map(p => (p.n === previous ? { ...p, endedAt: at } : p)),
      { n, startedAt: at, events: [] },
    ],
  }
}

/** The chosen end time, or now. Throws if it would cut off recorded activity. */
export function checkedEnd(session: Session, endedAt?: number): number {
  const now = Date.now(),
    end = endedAt ?? now
  const error = endTimeError(end, latestActivityAt(session), now)
  if (error) throw new Error(error)
  return end
}

export function finished(session: Session, puff: number, endedAt: number): Session {
  return { ...session, endedAt, puffs: session.puffs.map(p => (p.n === puff ? { ...p, endedAt } : p)) }
}

/** Reopens the last puff, or opens a new one at `now` if an edit removed them all. */
export function reopened(session: Session, now: number): Session {
  const { puffs } = session
  const open = puffs.length
    ? [...puffs.slice(0, -1), { ...puffs[puffs.length - 1], endedAt: undefined }]
    : [{ n: lastPuffNumber(session) + 1, startedAt: now, events: [] }]
  return { ...session, endedAt: undefined, puffs: open, lastPuff: lastPuffNumber({ ...session, puffs: open }) }
}

export function withoutPuffs(session: Session, numbers: number[]): Session {
  return { ...session, lastPuff: lastPuffNumber(session), puffs: session.puffs.filter(p => !numbers.includes(p.n)) }
}

/** Repeats a discard that was already accepted. Does nothing if the puff can no longer be discarded. */
export function withDiscardedPuff(session: Session, n: number): Session {
  const possible = session.endedAt === undefined && session.puffs.length > 1 && session.puffs.some(p => p.n === n)
  return possible ? discardSessionPuff(session, n) : session
}

// --- Changes to the journal ---------------------------------------------

export const findSession = (store: Store, id: string) =>
  store.active?.id === id ? store.active : store.sessions.find(s => s.id === id)

export function updateSession(store: Store, id: string, change: (session: Session) => Session): Store {
  return {
    ...store,
    active: store.active?.id === id ? change(store.active) : store.active,
    sessions: store.sessions.map(s => (s.id === id ? change(s) : s)),
  }
}

/** Files a finished session first in history. */
export function fileSession(store: Store, session: Session): Store {
  return {
    ...store,
    active: store.active?.id === session.id ? null : store.active,
    sessions: [session, ...store.sessions.filter(s => s.id !== session.id)],
  }
}

export function activateSession(store: Store, session: Session): Store {
  return { ...store, active: session, sessions: store.sessions.filter(s => s.id !== session.id) }
}

export function withoutSession(store: Store, id: string): Store {
  return { ...store, sessions: store.sessions.filter(s => s.id !== id) }
}
