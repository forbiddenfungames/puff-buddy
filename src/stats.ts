import { compareMoods } from './moods'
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
