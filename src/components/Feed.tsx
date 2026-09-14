import { useState } from 'react'
import type { PuffEvent } from '../types'
import { moodToneClass } from '../moods'
import { fmtClock, fmtOffset } from '../time'

interface Row {
  key: string
  at: number
  lastAt: number
  kind: 'mood' | 'note'
  moods: { emoji: string; label: string; count: number }[]
  text?: string
  count: number
  ids: string[]
}

/** Consecutive events of one kind share a row for one minute from its first event. */
export function groupEvents(events: PuffEvent[], windowMs = 60_000): Row[] {
  const rows: Row[] = []
  for (const ev of events) {
    const last = rows[rows.length - 1]
    if (last && last.kind === ev.kind && ev.at >= last.lastAt && ev.at - last.at <= windowMs) {
      if (ev.kind === 'mood') {
        const mood = last.moods.find(m => m.emoji === ev.emoji)
        if (mood) mood.count += 1
        else last.moods.push({ emoji: ev.emoji, label: ev.label, count: 1 })
      } else {
        last.text += `\n${ev.text}`
      }
      last.count += 1
      last.lastAt = ev.at
      last.ids.push(ev.id)
      continue
    }
    rows.push(
      ev.kind === 'mood'
        ? { key: ev.id, at: ev.at, lastAt: ev.at, kind: 'mood', moods: [{ emoji: ev.emoji, label: ev.label, count: 1 }], count: 1, ids: [ev.id] }
        : { key: ev.id, at: ev.at, lastAt: ev.at, kind: 'note', moods: [], text: ev.text, count: 1, ids: [ev.id] },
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
  const [toggledTimes, setToggledTimes] = useState<Set<string>>(() => new Set())
  const rows = groupEvents(events)
  if (order === 'newest') rows.reverse()
  if (rows.length === 0) return <p className="feed-empty">{emptyText}</p>
  return (
    <ol className="feed">
      {rows.map(r => {
        const absolute = showClock !== toggledTimes.has(r.key)
        return (
        <li key={r.key} className={`feed-row feed-${r.kind}`}>
          <button type="button" className="feed-time"
            title={absolute ? 'Show time since puff started' : 'Show absolute time'}
            aria-label={`${absolute ? fmtClock(r.at) : fmtOffset(r.at - since)}. ${absolute ? 'Show time since puff started' : 'Show absolute time'}`}
            onClick={() => setToggledTimes(previous => {
              const next = new Set(previous)
              if (next.has(r.key)) next.delete(r.key)
              else next.add(r.key)
              return next
            })}>
            <time dateTime={new Date(r.at).toISOString()}>
              {absolute ? fmtClock(r.at) : fmtOffset(r.at - since)}
            </time>
          </button>
          {r.kind === 'mood' ? (
            <span className="feed-body feed-moods">
              {r.moods.map(mood => (
                <span key={mood.emoji} className={`effect-tag ${moodToneClass(mood.label)}`}>
                  <span className="feed-emoji" aria-hidden="true">{mood.emoji}</span>
                  {mood.label}
                  {mood.count > 1 && <span className="feed-mult"> ×{mood.count}</span>}
                </span>
              ))}
            </span>
          ) : (
            <span className="feed-body feed-note-text">{r.text}</span>
          )}
          {onRemove ? (
            <button
              type="button"
              className="feed-remove"
              aria-label={r.kind === 'note' ? (r.count > 1 ? 'Remove grouped notes' : 'Remove note') : `Remove ${r.moods.map(m => m.label).join(', ')}`}
              onClick={() => r.ids.forEach(onRemove)}
            >
              ×
            </button>
          ) : (
            <span />
          )}
        </li>
        )
      })}
    </ol>
  )
}
