import { useEffect, useState } from 'react'
import { Ember } from '../components/Ember'
import { Feed } from '../components/Feed'
import { MoodGrid } from '../components/MoodGrid'
import { Tally } from '../components/Tally'
import { moodCounts } from '../stats'
import { fmtDate, fmtTimer } from '../time'
import type { Session } from '../types'

export function LiveScreen({
  session,
  onMood,
  onNote,
  onRemove,
  onAnother,
  onDone,
  onDiscard,
}: {
  session: Session
  onMood: (emoji: string, label: string) => void
  onNote: (text: string) => void
  onRemove: (id: string) => void
  onAnother: () => void
  onDone: () => void
  onDiscard: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const [note, setNote] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (!confirmDiscard) return
    const t = setTimeout(() => setConfirmDiscard(false), 4000)
    return () => clearTimeout(t)
  }, [confirmDiscard])

  const puff = session.puffs[session.puffs.length - 1]
  const counts = moodCounts(puff.events)
  const puffCount = session.puffs.length

  const submitNote = () => {
    const text = note.trim()
    if (!text) return
    onNote(text)
    setNote('')
  }

  const another = () => {
    setNote('')
    onAnother()
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  return (
    <div className="live">
      <header className="live-head">
        <div className="live-strain">
          <span className={`type-dot type-${session.strain.type}`} />
          {session.strain.name}
        </div>
        <div className="live-meta">
          <span>{session.grams} g</span>
          <span className="sep">·</span>
          <span>{fmtDate(session.date)}</span>
          <span className="sep">·</span>
          <span>
            session <span className="mono">{fmtTimer(now - session.startedAt)}</span>
          </span>
        </div>
        <div className="live-tally">
          <Tally n={puffCount} />
          <span>{puffCount === 1 ? 'first puff of the session' : `${puffCount} puffs so far`}</span>
        </div>
      </header>

      <Ember n={puff.n} startedAt={puff.startedAt} now={now} />

      <section className="block">
        <h2 className="block-title">How's your head?</h2>
        <MoodGrid counts={counts} onTap={m => onMood(m.emoji, m.label)} />
      </section>

      <section className="block">
        <div className="composer">
          <textarea
            className="input composer-input"
            rows={1}
            placeholder="Leave a note about this puff…"
            aria-label="Note"
            value={note}
            onChange={e => setNote(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submitNote()
              }
            }}
          />
          <button type="button" className="btn btn-secondary" onClick={submitNote} disabled={!note.trim()}>
            Add note
          </button>
        </div>
      </section>

      <section className="block">
        <h2 className="block-title">
          This puff <span className="live-dot" aria-hidden="true" /> <span className="block-sub">live</span>
        </h2>
        <Feed
          events={puff.events}
          since={puff.startedAt}
          order="newest"
          onRemove={onRemove}
          emptyText="Nothing yet. Tap a mood or leave a note; every tap is timestamped from when this puff started."
        />
      </section>

      <footer className="live-foot">
        <button
          type="button"
          className="link link-danger"
          onClick={() => (confirmDiscard ? onDiscard() : setConfirmDiscard(true))}
        >
          {confirmDiscard ? 'Tap again to discard this session for good' : 'Discard session'}
        </button>
      </footer>

      <div className="actionbar">
        <div className="actionbar-inner">
          <button type="button" className="btn btn-primary btn-xl" onClick={another}>
            Another puff
          </button>
          <button type="button" className="btn btn-secondary btn-xl" onClick={onDone}>
            I am done!
          </button>
        </div>
      </div>
    </div>
  )
}
