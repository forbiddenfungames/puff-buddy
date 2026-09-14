import { useEffect, useState } from 'react'
import { Feed } from '../components/Feed'
import { copyRich, sessionBlocks, toHTML, toMarkdown } from '../readable'
import { Tally } from '../components/Tally'
import { noteCount, sessionMoods } from '../stats'
import { moodToneClass } from '../moods'
import { fmtClock, fmtDate, fmtMinutes } from '../time'
import { TYPE_LABEL, type Session } from '../types'


export function SessionDetail({
  session,
  justFinished,
  editing,
  onEdit,
  onCloseEdit,
  canResume,
  onSave,
  onBack,
  onDelete,
  onResume,
  onNew,
}: {
  session: Session
  justFinished?: boolean
  editing: boolean
  onEdit: () => void
  onCloseEdit: () => void
  canResume: boolean
  onSave: (removed: number[]) => boolean | Promise<boolean>
  onBack: () => void
  onDelete: () => void
  onResume: () => boolean | Promise<boolean>
  onNew: () => void
}) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [removed, setRemoved] = useState<number[]>([])
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const preview = editing ? { ...session, puffs: session.puffs.filter(p => !removed.includes(p.n)) } : session

  useEffect(() => {
    setRemoved([]); setError(''); setConfirmDelete(false)
    if (editing) setSaved(false)
  }, [editing])

  const save = async () => {
    if (working) return
    setWorking(true); setError('')
    try {
      if (!await onSave(removed)) throw new Error('Changes could not be saved. Check your connection and try again.')
      onCloseEdit(); setRemoved([]); setSaved(true)
    } catch (err) { setError(err instanceof Error ? err.message : 'Changes could not be saved.') }
    finally { setWorking(false) }
  }
  const resume = async () => {
    if (working || !canResume) return
    setWorking(true); setError('')
    try {
      if (!await onResume()) throw new Error('The session could not be resumed. Check your connection and try again.')
    } catch (err) { setError(err instanceof Error ? err.message : 'The session could not be resumed.') }
    finally { setWorking(false) }
  }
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

  const totals = sessionMoods(preview)
  const notes = noteCount(preview)
  const duration = (session.endedAt ?? session.startedAt) - session.startedAt
  const puffs = preview.puffs.length

  return (
    <div className="detail">
      {justFinished && !editing && (
        <div className="banner" role="status">
          <span>
            <strong>Session saved.</strong> {puffs} {puffs === 1 ? 'puff' : 'puffs'} over {fmtMinutes(duration)}
            {notes > 0 ? `, ${notes} ${notes === 1 ? 'note' : 'notes'}` : ''}.
          </span>
          <button type="button" className="link" disabled={!canResume || working} onClick={() => void resume()}>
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
        <span>lasted {fmtMinutes(duration)}</span>
      </div>
      <div className="detail-row">
        <div className="live-tally">
          <Tally n={puffs} />
          <span>
            {puffs} {puffs === 1 ? 'puff' : 'puffs'}
          </span>
        </div>
        <div className="detail-copy">
          <button type="button" className="btn btn-ghost btn-sm" disabled={editing || working} onClick={copySession}>
            Copy as text
          </button>
          {copied === 'ok' && <span className="detail-copied">Copied. Paste it into Google Docs or Notes.</span>}
          {copied === 'fail' && <span className="detail-copied is-error">Clipboard unavailable.</span>}
        </div>
      </div>

      {editing ? (
        <section className="session-editor" aria-label="Edit session">
          <h2 className="block-title">Edit session</h2>
          <p>Delete individual puffs below. Their moods and notes will be removed when you save.</p>
          <p role="status">{removed.length} {removed.length === 1 ? 'puff' : 'puffs'} marked for deletion.</p>
          <div className="data-actions">
            <button type="button" className="btn btn-primary" disabled={working || removed.length === 0} onClick={() => void save()}>{working ? 'Saving…' : 'Save changes'}</button>
            <button type="button" className="btn btn-ghost" disabled={working} onClick={onCloseEdit}>Cancel</button>
          </div>
        </section>
      ) : (
        <div className="session-actions">
          <button type="button" className="btn btn-secondary" disabled={!canResume || working} onClick={() => void resume()}>{working ? 'Resuming…' : 'Resume session'}</button>
          <button type="button" className="btn btn-ghost" disabled={working} onClick={onEdit}>Edit session</button>
          {!canResume && <p className="data-copy">Finish the active session before resuming this one.</p>}
        </div>
      )}
      {error && <p className="sync-error" role="alert">{error}</p>}
      {saved && <p className="data-status" role="status">Session changes saved.</p>}

      {totals.length > 0 && (
        <section className="block">
          <h2 className="block-title">Head, overall</h2>
          <div className="chips">
            {totals.map(t => (
              <span key={t.emoji} className={`chip chip-count effect-tag ${moodToneClass(t.label)}`}>
                <span aria-hidden="true">{t.emoji}</span> {t.label} <b>×{t.count}</b>
              </span>
            ))}
          </div>
        </section>
      )}

      {session.puffs.slice().reverse().map((p, index) => (
        <section className={'block puff-block' + (editing && removed.includes(p.n) ? ' is-removed' : '')} key={p.n}>
          <div className="puff-block-header">
            <h2 className="block-title">
              Puff {session.puffs.length - index}
              <span className="block-meta mono">
                {fmtClock(p.startedAt)}
                {p.endedAt ? ` · ${fmtMinutes(p.endedAt - p.startedAt)}` : ''}
              </span>
            </h2>
            {editing && <button type="button" className={'btn btn-sm ' + (removed.includes(p.n) ? 'btn-ghost' : 'btn-danger')}
              disabled={working} aria-label={`${removed.includes(p.n) ? 'Undo deletion of' : 'Delete'} puff ${session.puffs.length - index}`}
              onClick={() => setRemoved(ns => ns.includes(p.n) ? ns.filter(n => n !== p.n) : [...ns, p.n])}>
              {removed.includes(p.n) ? 'Undo deletion' : 'Delete puff'}
            </button>}
          </div>
          {editing && removed.includes(p.n) ? <p className="data-copy">Puff {session.puffs.length - index} will be deleted when you save.</p> :
            <Feed events={p.events} since={p.startedAt} order="newest" showClock emptyText="Nothing logged for this puff." />}
        </section>
      ))}
      {session.puffs.length === 0 && <p className="feed-empty">No puffs in this session. Resume to start a new puff.</p>}

      {!editing && <footer className="detail-foot">
        {justFinished && (
          <button type="button" className="btn btn-primary btn-xl" onClick={onNew}>
            Start a new session
          </button>
        )}
        <button
          type="button"
          className="link link-danger"
          disabled={working}
          onClick={() => (confirmDelete ? onDelete() : setConfirmDelete(true))}
        >
          {confirmDelete ? 'Tap again to delete this session for good' : 'Delete session'}
        </button>
      </footer>}
    </div>
  )
}
