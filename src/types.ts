export type StrainType = 'indica' | 'sativa' | 'hybrid' | 'unknown'

/** Fields shown in the Leafly search results. */
export interface StrainSummary {
  /** Name, e.g. "Blue Dream" */
  n: string
  /** Type */
  t: StrainType
  /** Leafly rating 0–5 (0 = unrated) */
  r: number
  /** Effects, e.g. ["Relaxed", "Happy"] */
  e: string[]
}

export interface Strain extends StrainSummary {
  /** Flavors, e.g. ["Blueberry", "Sweet"] */
  f: string[]
  /** One-sentence blurb */
  d: string
}

export interface SessionStrain {
  name: string
  type: StrainType
  /** True when the name was typed in rather than picked from the Leafly list. */
  custom?: boolean
}

/** groupId links the emotions and text saved by one popup submission. */
export type PuffEvent = { groupId?: string } & (
  | { id: string; at: number; kind: 'mood'; emoji: string; label: string }
  | { id: string; at: number; kind: 'note'; text: string }
)

export interface Puff {
  /** Stable storage identity. Display the position in session.puffs + 1 as the puff number. */
  n: number
  startedAt: number
  endedAt?: number
  /** Chronological mood taps and notes, each with its own timestamp */
  events: PuffEvent[]
}

export interface Session {
  id: string
  /** Local calendar date the user chose, YYYY-MM-DD */
  date: string
  strain: SessionStrain
  grams: number
  startedAt: number
  endedAt?: number
  /** Highest allocated puff number, retained when the last puff is discarded. */
  lastPuff?: number
  /** Identifies this run of a synced session after reopening it from History. */
  lifecycleRevision?: number
  puffs: Puff[]
}

export interface SessionSummary extends Pick<Session, 'id' | 'date' | 'strain' | 'grams' | 'startedAt'> {
  endedAt: number
  puffCount: number
}

export interface Store {
  version: 1
  /** Finished sessions, most recent first */
  sessions: Session[]
  /** The session currently in progress, if any */
  active: Session | null
}

export const TYPE_LABEL: Record<StrainType, string> = {
  indica: 'Indica',
  sativa: 'Sativa',
  hybrid: 'Hybrid',
  unknown: 'Custom',
}
