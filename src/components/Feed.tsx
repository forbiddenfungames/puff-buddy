import type { PuffEvent } from '../types'
import { moodToneClass } from '../moods'
import { fmtClock, fmtOffset } from '../time'

interface Row {
  key: string
  at: number
  lastAt: number
  kind: 'mood' | 'note'
  emoji?: string
  label?: string
  text?: string
  count: number
  ids: string[]
}

/** Rapid repeat taps of the same emoji (within 10 s of each other) fold into one row with a ×N. */
export function groupEvents(events: PuffEvent[], windowMs = 10_000): Row[] {
  const rows: Row[] = []
  for (const ev of events) {
    const last = rows[rows.length - 1]
    if (ev.kind === 'mood' && last && last.kind === 'mood' && last.emoji === ev.emoji && ev.at - last.lastAt <= windowMs) {
      last.count += 1
      last.lastAt = ev.at
      last.ids.push(ev.id)
      continue
    }
    rows.push(
      ev.kind === 'mood'
        ? { key: ev.id, at: ev.at, lastAt: ev.at, kind: 'mood', emoji: ev.emoji, label: ev.label, count: 1, ids: [ev.id] }
        : { key: ev.id, at: ev.at, lastAt: ev.at, kind: 'note', text: ev.text, count: 1, ids: [ev.id] },
    )
  }
  return rows
}

export function Feed({
  events,
  since,
  order = 'newest',
  showClock = false,
  onRemove,
  emptyText,
}: {
  events: PuffEvent[]
  /** Reference moment for the "+m:ss" offsets (usually the puff start). */
  since: number
  order?: 'newest' | 'oldest'
  showClock?: boolean
  onRemove?: (id: string) => void
  emptyText: string
}) {
  const rows = groupEvents(events)
  if (order === 'newest') rows.reverse()
  if (rows.length === 0) return <p className="feed-empty">{emptyText}</p>
  return (
    <ol className="feed">
      {rows.map(r => (
        <li key={r.key} className={`feed-row feed-${r.kind}`}>
          <time className="feed-time" dateTime={new Date(r.at).toISOString()} title={fmtClock(r.at)}>
            {fmtOffset(r.at - since)}
            {showClock && <span className="feed-clock">{fmtClock(r.at)}</span>}
          </time>
          {r.kind === 'mood' ? (
            <span className={`feed-body effect-tag ${moodToneClass(r.label ?? '')}`}>
              <span className="feed-emoji" aria-hidden="true">
                {r.emoji}
              </span>
              {r.label}
              {r.count > 1 && <span className="feed-mult"> ×{r.count}</span>}
            </span>
          ) : (
            <span className="feed-body feed-note-text">{r.text}</span>
          )}
          {onRemove ? (
            <button
              type="button"
              className="feed-remove"
              aria-label={r.kind === 'note' ? 'Remove note' : `Remove ${r.label}`}
              onClick={() => r.ids.forEach(onRemove)}
            >
              ×
            </button>
          ) : (
            <span />
          )}
        </li>
      ))}
    </ol>
  )
}
