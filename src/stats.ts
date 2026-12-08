import { compareMoods, moodTone } from './moods'
import { strainKey } from './strains'
import type { PuffEvent, Session } from './types'

export interface MoodTotal {
  emoji: string
  label: string
  count: number
}

/** Tap count per emoji for a list of events. */
export function moodCounts(events: PuffEvent[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const ev of events) {
    if (ev.kind === 'mood') m.set(ev.emoji, (m.get(ev.emoji) ?? 0) + 1)
  }
  return m
}

/** Mood totals across every puff of a session, in popup order. */
export function sessionMoods(session: Session): MoodTotal[] {
  const totals = new Map<string, MoodTotal>()
  for (const p of session.puffs) {
    for (const ev of p.events) {
      if (ev.kind !== 'mood') continue
      const t = totals.get(ev.emoji) ?? { emoji: ev.emoji, label: ev.label, count: 0 }
      t.count += 1
      totals.set(ev.emoji, t)
    }
  }
  return [...totals.values()].sort(compareMoods)
}

export function noteCount(session: Session): number {
  return session.puffs.reduce((n, p) => n + p.events.filter(e => e.kind === 'note').length, 0)
}

export interface SessionTotals {
  sessions: number
  puffs: number
  durationMs: number
  grams: number
  positive: number
  negative: number
  notes: number
}

type StrainTotals = SessionTotals & { name: string }

export type StrainSort = {
  key: 'name' | keyof SessionTotals
  direction: 'ascending' | 'descending'
}

export const defaultStrainSort: StrainSort = { key: 'sessions', direction: 'descending' }

export function nextStrainSort(current: StrainSort, key: StrainSort['key']): StrainSort {
  if (current.key === key) {
    return { key, direction: current.direction === 'ascending' ? 'descending' : 'ascending' }
  }
  return { key, direction: key === 'name' ? 'ascending' : 'descending' }
}

export function sortStrains(strains: readonly StrainTotals[], { key, direction }: StrainSort) {
  const order = direction === 'ascending' ? 1 : -1
  return [...strains].sort((a, b) => {
    if (key === 'name') return order * a.name.localeCompare(b.name)
    return order * (a[key] - b[key]) || a.name.localeCompare(b.name)
  })
}

function emptyTotals(): SessionTotals {
  return { sessions: 0, puffs: 0, durationMs: 0, grams: 0, positive: 0, negative: 0, notes: 0 }
}

export function historyStrainName(session: Session) {
  return session.strain.name.trim().replace(/\s+/g, ' ') || 'Unknown strain'
}

/** All saved sessions, including imported records with no usable end time. */
export function historyStats(sessions: readonly Session[]) {
  const total = emptyTotals()
  const byStrain = new Map<string, StrainTotals>()
  for (const session of sessions) {
    const name = historyStrainName(session)
    const key = strainKey(name)
    let strain = byStrain.get(key)
    if (!strain) {
      strain = { name, ...emptyTotals() }
      byStrain.set(key, strain)
    }

    const durationMs = Math.max(0, (session.endedAt ?? session.startedAt) - session.startedAt)
    for (const totals of [total, strain]) {
      totals.sessions += 1
      totals.puffs += session.puffs.length
      totals.durationMs += durationMs
      totals.grams += session.grams
    }

    for (const puff of session.puffs) {
      for (const event of puff.events) {
        const metric = event.kind === 'note' ? 'notes' : moodTone(event.label)
        if (!metric) continue
        total[metric] += 1
        strain[metric] += 1
      }
    }
  }
  return { total, strains: [...byStrain.values()] }
}
