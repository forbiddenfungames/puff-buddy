import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { moodToneClass } from '../moods'
import { layoutTimeline, MARK_SPACING } from '../sessionTimeline'
import { fmtClock } from '../time'
import type { Session } from '../types'
import { SearchHighlight } from './SearchHighlight'

function NoteIcon() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d="M5 2h10a2 2 0 0 1 2 2v9l-5 5H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" fill="var(--sunflower)" />
      <path d="M12 18v-5h5M6.5 7h7m-7 3h5" />
    </svg>
  )
}

export const SessionTimeline = memo(function SessionTimeline({
  session,
  terms,
}: {
  session: Session
  terms?: RegExp[]
}) {
  const plot = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(300)
  const [now, setNow] = useState(Date.now)
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    if (!plot.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(plot.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (session.endedAt !== undefined) return
    const timer = setInterval(() => setNow(Date.now()), 15000)
    return () => clearInterval(timer)
  }, [session.endedAt])

  const { marks, eventRows, puffRows } = useMemo(() => layoutTimeline(session, width, now), [session, width, now])
  const current = marks.find(mark => mark.key === selected)
  const highlight = (text: string) => <SearchHighlight text={text} terms={terms} />
  return (
    <div
      className="session-timeline"
      role="group"
      aria-label="Session timeline"
      onKeyDown={e => {
        if (e.key === 'Escape') setSelected(null)
      }}
    >
      <div
        ref={plot}
        className="timeline-plot"
        style={{
          paddingTop: eventRows * MARK_SPACING + 6,
          paddingBottom: puffRows * MARK_SPACING + 6,
        }}
      >
        <div className="timeline-axis">
          {marks.map(({ key, at, puff, event, members, position, row, width }) => {
            const name = event?.kind === 'mood' ? event.label : 'Note'
            const count = members.length > 1 ? `×${members.length}` : ''
            const last = members[members.length - 1]
            const puffs = last.puff === puff ? `Puff ${puff}` : `Puffs ${puff}–${last.puff}`
            const label = [event && (count ? `${name} ${count}` : name), puffs, fmtClock(at)]
              .filter(Boolean)
              .join(' · ')
            const tone = event?.kind === 'mood' ? ' ' + moodToneClass(event.label) : ''
            const puffLabel = `puff ${puff}`
            const markPuff = !event && terms?.some(term => term.exec(puffLabel)?.[0] === puffLabel)
            const style = { left: `${position * 100}%`, '--distance': `${row * MARK_SPACING + 19}px` } as CSSProperties
            return (
              <span key={key} className={`timeline-mark timeline-${event?.kind ?? 'puff'}${tone}`} style={style}>
                <button
                  type="button"
                  style={{ width }}
                  aria-label={label}
                  title={label}
                  aria-pressed={selected === key}
                  onClick={() => setSelected(selected === key ? null : key)}
                >
                  {event?.kind === 'note' ? (
                    <NoteIcon />
                  ) : markPuff ? (
                    <mark>{puff}</mark>
                  ) : (
                    highlight(event?.emoji ?? String(puff))
                  )}
                  {count && <b>{highlight(count)}</b>}
                </button>
              </span>
            )
          })}
        </div>
      </div>
      {current && (
        <div className="timeline-caption" role="status">
          {current.members.map(({ key, at, puff, event }) => (
            <div key={key}>
              <span className="mono">{highlight(fmtClock(at, current.members.length > 1))}</span>
              <span>
                {highlight(`Puff ${puff}`)}
                {event && ' · '}
                {event && highlight(event.kind === 'note' ? event.text : event.label)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
})
