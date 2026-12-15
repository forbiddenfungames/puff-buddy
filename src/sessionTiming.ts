import type { Session } from './types'

/** A reminder to check the end time, never an automatic end. */
export const LONG_SESSION_MS = 2 * 60 * 60 * 1000

export function firstPuffAt(session: Session): number {
  return session.puffs.reduce(
    (first, puff) => Math.min(first, puff.startedAt),
    session.puffs[0]?.startedAt ?? session.startedAt,
  )
}

export function isLongSession(session: Session, now: number): boolean {
  return now - firstPuffAt(session) >= LONG_SESSION_MS
}

/** An adjusted end must still contain every recorded puff, mood and note. */
export function latestActivityAt(session: Session): number {
  return session.puffs.reduce(
    (latest, puff) =>
      puff.events.reduce(
        (at, event) => Math.max(at, event.at),
        Math.max(latest, puff.startedAt, puff.endedAt ?? puff.startedAt),
      ),
    session.startedAt,
  )
}

export function endTimeError(endedAt: number, earliest: number, now: number): string {
  if (!Number.isFinite(endedAt)) return 'Choose a valid end date and time.'
  if (endedAt > now) return 'The end time cannot be in the future.'
  if (endedAt < earliest) return 'The end time must be at or after your last puff, mood or note.'
  return ''
}

/** datetime-local expects local time, including when a session crosses midnight. */
export function localDateTime(at: number): string {
  const date = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}
