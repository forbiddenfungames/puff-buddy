import type { PuffEvent, Session } from './types'

type Mark = {
  key: string
  at: number
  puff: number
  event?: PuffEvent
}

export const MARK_SPACING = 30
const GROUP_WINDOW = 60_000

/** Anchor each group to its first tap so a run of taps cannot stretch across the session. */
function groupMarks(ordered: Mark[]) {
  type Group = Mark & { members: Mark[] }
  const groups: Group[] = []
  const latest = new Map<string, Group>()
  for (const point of ordered) {
    const event = point.event
    const kind = event?.kind === 'mood' ? `mood:${event.emoji}` : event?.kind
    const previous = kind && latest.get(kind)
    if (previous && point.at - previous.at <= GROUP_WINDOW) {
      previous.members.push(point)
    } else {
      const group = { ...point, members: [point] }
      groups.push(group)
      if (kind) latest.set(kind, group)
    }
  }
  return groups
}

/** Keep a shared time axis. Collisions change only the row, never the timestamp. */
export function layoutTimeline(session: Session, width: number, now: number) {
  const points: Mark[] = []
  session.puffs.forEach((p, index) => {
    const puff = index + 1
    points.push({ key: `puff:${p.n}`, at: p.startedAt, puff })
    for (const [i, event] of p.events.entries()) {
      points.push({ key: `${p.n}:${i}:${event.id}`, at: event.at, puff, event })
    }
  })

  // Imports and clock skew can put valid events outside the saved session bounds.
  const valid = (at: number) => Number.isFinite(new Date(at).getTime())
  const ordered = points.filter(point => valid(point.at)).sort((a, b) => a.at - b.at)
  if (!ordered.length) return { marks: [], eventRows: 0, puffRows: 0 }
  const first = ordered[0].at
  const last = ordered[ordered.length - 1].at
  const start = valid(session.startedAt) ? Math.min(first, session.startedAt) : first
  const end = session.endedAt ?? now
  const duration = (valid(end) ? Math.max(last, end) : last) - start
  const events: number[] = []
  const puffs: number[] = []
  const marks = groupMarks(ordered).map(point => {
    const position = duration > 0 ? (point.at - start) / duration : 0
    const rows = point.event ? events : puffs
    const x = position * width
    const count = point.members.length
    const markerWidth = count === 1 ? 26 : 38 + String(count).length * 7
    let row = rows.findIndex(nextFree => x - markerWidth / 2 >= nextFree)
    if (row === -1) row = rows.length
    rows[row] = x + markerWidth / 2 + 4
    return { ...point, position, row, width: markerWidth }
  })
  return { marks, eventRows: events.length, puffRows: puffs.length }
}
