import { useId, useRef, useState } from 'react'
import type { PuffEvent } from '../types'
import { compareMoods, moodToneClass } from '../moods'
import { fmtClock, fmtOffset } from '../time'

interface Row {
  key: string
  groupId?: string
  at: number
  lastAt: number
  kind: 'mood' | 'note'
  moods: { emoji: string; label: string; count: number }[]
  text?: string
  count: number
  ids: string[]
}

function removalText(row: Row) {
  const moods = row.moods.length > 0
  const word = row.text === undefined ? 'emotion' : 'note'
  // A popup submission holds one note; several entries without moods are grouped notes.
  const many = row.count > 1 && (word === 'emotion' || !moods)
  const [these, entry] = many ? ['these', word + 's'] : ['this', word]
  return {
    title: `Remove ${these} ${entry}?`,
    copy: `${many ? 'These' : 'This'} ${entry}${word === 'note' && moods ? ' and its emotions' : ''} will be removed.`,
    action: `Remove ${entry}`,
  }
}

/** Popup submissions stay distinct; only consecutive main-screen text notes merge by time. */
export function groupEvents(events: PuffEvent[], windowMs = 60_000): Row[] {
  const rows: Row[] = []
  for (const ev of events) {
    const last = rows[rows.length - 1]
    const sameSubmission = ev.groupId && last?.groupId === ev.groupId
    const nearbyNotes =
      last &&
      !last.groupId &&
      !ev.groupId &&
      last.kind === 'note' &&
      ev.kind === 'note' &&
      ev.at >= last.lastAt &&
      ev.at - last.at <= windowMs
    if (last && (sameSubmission || nearbyNotes)) {
      if (ev.kind === 'mood') {
        last.kind = 'mood'
        const mood = last.moods.find(m => m.emoji === ev.emoji)
        if (mood) mood.count += 1
        else last.moods.push({ emoji: ev.emoji, label: ev.label, count: 1 })
      } else {
        last.text = last.text === undefined ? ev.text : `${last.text}\n${ev.text}`
      }
      last.count += 1
      last.lastAt = ev.at
      last.ids.push(ev.id)
      continue
    }
    rows.push(
      ev.kind === 'mood'
        ? {
            key: ev.groupId ? `group:${ev.groupId}` : ev.id,
            groupId: ev.groupId,
            at: ev.at,
            lastAt: ev.at,
            kind: 'mood',
            moods: [{ emoji: ev.emoji, label: ev.label, count: 1 }],
            count: 1,
            ids: [ev.id],
          }
        : {
            key: ev.groupId ? `group:${ev.groupId}` : ev.id,
            groupId: ev.groupId,
            at: ev.at,
            lastAt: ev.at,
            kind: 'note',
            moods: [],
            text: ev.text,
            count: 1,
            ids: [ev.id],
          },
    )
  }
  for (const row of rows) row.moods.sort(compareMoods)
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
  emptyText?: string
}) {
  const [toggledTimes, setToggledTimes] = useState<Set<string>>(() => new Set())
  const [pendingRemoval, setPendingRemoval] = useState<Row | null>(null)
  const removalDialog = useRef<HTMLDialogElement>(null)
  const confirmationId = useId()
  const cancelRemoval = () => {
    removalDialog.current?.close()
    setPendingRemoval(null)
  }
  const removal = pendingRemoval && removalText(pendingRemoval)
  const rows = groupEvents(events)
  if (order === 'newest') rows.reverse()
  if (rows.length === 0) return emptyText ? <p className="feed-empty">{emptyText}</p> : null
  return (
    <>
      <ol className="feed">
        {rows.map(r => {
          const absolute = showClock !== toggledTimes.has(r.key)
          return (
            <li key={r.key} className={`feed-row feed-${r.kind}`}>
              <button
                type="button"
                className="feed-time"
                title={absolute ? 'Show time since puff started' : 'Show absolute time'}
                aria-label={`${absolute ? fmtClock(r.at) : fmtOffset(r.at - since)}. ${absolute ? 'Show time since puff started' : 'Show absolute time'}`}
                onClick={() =>
                  setToggledTimes(previous => {
                    const next = new Set(previous)
                    if (next.has(r.key)) next.delete(r.key)
                    else next.add(r.key)
                    return next
                  })
                }
              >
                <time dateTime={new Date(r.at).toJSON() ?? undefined}>
                  {absolute ? fmtClock(r.at) : fmtOffset(r.at - since)}
                </time>
              </button>
              <span className={`feed-body${r.moods.length ? ' feed-moods' : ''}`}>
                {r.moods.map(mood => (
                  <span key={mood.emoji} className={`effect-tag ${moodToneClass(mood.label)}`}>
                    <span className="feed-emoji" aria-hidden="true">
                      {mood.emoji}
                    </span>
                    {mood.label}
                    {mood.count > 1 && <span className="feed-mult"> ×{mood.count}</span>}
                  </span>
                ))}
                {r.text !== undefined && <span className="feed-note-text">{r.text}</span>}
              </span>
              {onRemove ? (
                <button
                  type="button"
                  className="feed-remove"
                  aria-label={
                    r.kind === 'note'
                      ? r.count > 1
                        ? 'Remove grouped notes'
                        : 'Remove note'
                      : `Remove ${r.moods.map(m => m.label).join(', ')}${r.text !== undefined ? ' and note' : ''}`
                  }
                  onClick={() => {
                    setPendingRemoval(r)
                    removalDialog.current?.showModal()
                  }}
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
      <dialog
        ref={removalDialog}
        className="confirm-dialog"
        aria-labelledby={`${confirmationId}-title`}
        aria-describedby={`${confirmationId}-copy`}
        onCancel={event => {
          event.preventDefault()
          cancelRemoval()
        }}
      >
        <h2 id={`${confirmationId}-title`}>{removal?.title}</h2>
        <p id={`${confirmationId}-copy`}>{removal?.copy}</p>
        <div className="data-actions">
          <button type="button" className="btn btn-secondary" autoFocus onClick={cancelRemoval}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              const ids = pendingRemoval?.ids ?? []
              cancelRemoval()
              ids.forEach(id => onRemove?.(id))
            }}
          >
            {removal?.action}
          </button>
        </div>
      </dialog>
    </>
  )
}
