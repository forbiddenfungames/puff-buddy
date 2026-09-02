import { useEffect, useState } from 'react'
import { Feed } from '../components/Feed'
import { copyRich, sessionBlocks, toHTML, toMarkdown } from '../readable'
import { Tally } from '../components/Tally'
import { noteCount, sessionMoods } from '../stats'
import { fmtClock, fmtDate, fmtWords } from '../time'
import { TYPE_LABEL, type Session } from '../types'


export function SessionDetail({
  session,
  justFinished,
  onBack,
  onDelete,
  onResume,
  onNew,
}: {
  session: Session
  justFinished?: boolean
  onBack: () => void
  onDelete: () => void
  onResume: () => void
  onNew: () => void
}) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null)
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(null), 3500)
    return () => clearTimeout(t)
  }, [copied])

  const copySession = async () => {
    const blocks = sessionBlocks(session, 1)
    setCopied((await copyRich(toHTML(blocks), toMarkdown(blocks))) ? 'ok' : 'fail')
  }
  useEffect(() => {
    if (!confirmDelete) return
    const t = setTimeout(() => setConfirmDelete(false), 4000)
    return () => clearTimeout(t)
  }, [confirmDelete])

  const totals = sessionMoods(session)
  const notes = noteCount(session)
  const duration = (session.endedAt ?? session.startedAt) - session.startedAt
  const puffs = session.puffs.length

  return (
    <div className="detail">
      {justFinished && (
        <div className="banner" role="status">
          <span>
            <strong>Session saved.</strong> {puffs} {puffs === 1 ? 'puff' : 'puffs'} over {fmtWords(duration)}
            {notes > 0 ? `, ${notes} ${notes === 1 ? 'note' : 'notes'}` : ''}.
          </span>
          <button type="button" className="link" onClick={onResume}>
            Not done yet? Resume
          </button>
        </div>
      )}
      {!justFinished && (
        <button type="button" className="link back" onClick={onBack}>
          ← History
        </button>
      )}

      <h1 className="h-display">{session.strain.name}</h1>
      <div className="detail-meta">
        <span className={`type-chip type-${session.strain.type}`}>{TYPE_LABEL[session.strain.type]}</span>
        <span className="sep">·</span>
        <span>{fmtDate(session.date, { year: true })}</span>
        <span className="sep">·</span>
        <span>
          started <span className="mono">{fmtClock(session.startedAt)}</span>
        </span>
        <span className="sep">·</span>
        <span>{session.grams} g</span>
        <span className="sep">·</span>
        <span>lasted {fmtWords(duration)}</span>
      </div>
      <div className="detail-row">
        <div className="live-tally">
          <Tally n={puffs} />
          <span>
            {puffs} {puffs === 1 ? 'puff' : 'puffs'}
          </span>
        </div>
        <div className="detail-copy">
          <button type="button" className="btn btn-ghost btn-sm" onClick={copySession}>
            Copy as text
          </button>
          {copied === 'ok' && <span className="detail-copied">Copied. Paste it into Google Docs or Notes.</span>}
          {copied === 'fail' && <span className="detail-copied is-error">Clipboard unavailable.</span>}
        </div>
      </div>

      {totals.length > 0 && (
        <section className="block">
          <h2 className="block-title">Head, overall</h2>
          <div className="chips">
            {totals.map(t => (
              <span key={t.emoji} className="chip chip-count">
                <span aria-hidden="true">{t.emoji}</span> {t.label} <b>×{t.count}</b>
              </span>
            ))}
          </div>
        </section>
      )}

      {session.puffs.map(p => (
        <section className="block puff-block" key={p.n}>
          <h2 className="block-title">
            Puff {p.n}
            <span className="block-meta mono">
              {fmtClock(p.startedAt)}
              {p.endedAt ? ` · ${fmtWords(p.endedAt - p.startedAt)}` : ''}
            </span>
          </h2>
          <Feed events={p.events} since={p.startedAt} order="oldest" showClock emptyText="Nothing logged for this puff." />
        </section>
      ))}

      <footer className="detail-foot">
        {justFinished && (
          <button type="button" className="btn btn-primary btn-xl" onClick={onNew}>
            Start a new session
          </button>
        )}
        <button
          type="button"
          className="link link-danger"
          onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
        >
          {confirmDelete ? 'Tap again to delete this session for good' : 'Delete session'}
        </button>
      </footer>
    </div>
  )
}
