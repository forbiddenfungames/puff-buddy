import { useEffect, useRef, useState } from 'react'
import { Feed } from '../components/Feed'
import { copyRich, sessionBlocks, toHTML, toMarkdown } from '../readable'
import { LeaflyLink } from '../components/LeaflyLink'
import { MoodTotals } from '../components/MoodTotals'
import { noteCount, sessionMoods } from '../stats'
import { fmtClock, fmtDate, fmtMinutes } from '../time'
import { TYPE_LABEL, type Session } from '../types'

export function SessionDetail({
  session,
  justFinished,
  saveState,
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
  saveState?: 'pending' | 'failed'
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
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const [removed, setRemoved] = useState<number[]>([])
  const [pending, setPending] = useState<'save' | 'resume' | null>(null)
  const working = pending !== null
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const preview = editing ? { ...session, puffs: session.puffs.filter(p => !removed.includes(p.n)) } : session

  useEffect(() => {
    setRemoved([])
    setError('')
    if (editing) setSaved(false)
  }, [editing])

  const save = async () => {
    if (working) return
    setPending('save')
    setError('')
    try {
      if (!(await onSave(removed))) throw new Error('Changes could not be saved. Check your connection and try again.')
      onCloseEdit()
      setRemoved([])
      setSaved(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Changes could not be saved.')
    } finally {
      setPending(null)
    }
  }
  const resume = async () => {
    if (working || !canResume || removed.length) return
    setPending('resume')
    setError('')
    try {
      if (!(await onResume())) throw new Error('The session could not be resumed. Check your connection and try again.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The session could not be resumed.')
    } finally {
      setPending(null)
    }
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

  const totals = sessionMoods(preview)
  const notes = noteCount(preview)
  const duration = (session.endedAt ?? session.startedAt) - session.startedAt
  const puffs = preview.puffs.length
  const moodSummary = totals.length > 0 && (
    <section className="block">
      <h2 className="block-title">How you felt</h2>
      <MoodTotals totals={totals} />
    </section>
  )

  return (
    <div className="detail">
      {justFinished && !editing && (
        <div className="banner" role="status">
          <span>
            <strong>
              {saveState === 'failed'
                ? 'Session finished. Check storage above.'
                : saveState === 'pending'
                  ? 'Session finished. Syncing…'
                  : 'Session saved.'}
            </strong>{' '}
            {puffs} {puffs === 1 ? 'puff' : 'puffs'} over {fmtMinutes(duration)}
            {notes > 0 ? `, ${notes} ${notes === 1 ? 'note' : 'notes'}` : ''}.
          </span>
        </div>
      )}
      {!justFinished && (
        <button type="button" className="link back" onClick={onBack}>
          ← History
        </button>
      )}

      <div className="strain-heading">
        <h1 className="h-display">{session.strain.name}</h1>
        <LeaflyLink strain={session.strain} />
      </div>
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
      {!editing && (
        <div className="detail-row">
          <span>
            {puffs} {puffs === 1 ? 'puff' : 'puffs'}
          </span>
          <div className="detail-copy">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={working}
              onClick={() => void copySession()}
            >
              Copy as text
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={working} onClick={onEdit}>
              Edit session
            </button>
            {copied === 'ok' && <span className="detail-copied">Session copied.</span>}
            {copied === 'fail' && <span className="detail-copied is-error">Clipboard unavailable.</span>}
          </div>
        </div>
      )}

      {editing && (
        <section className="session-editor" aria-labelledby="edit-session-title">
          <div>
            <h2 className="block-title" id="edit-session-title">
              Edit session
            </h2>
            <p role="status">
              {removed.length
                ? `${removed.length} ${removed.length === 1 ? 'puff' : 'puffs'} marked for deletion`
                : `${puffs} ${puffs === 1 ? 'puff' : 'puffs'}`}
            </p>
          </div>
          <div className="data-actions">
            <button type="button" className="btn btn-ghost btn-sm" disabled={working} onClick={onCloseEdit}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={working || removed.length === 0}
              onClick={() => void save()}
            >
              {pending === 'save' ? 'Saving…' : 'Save changes'}
            </button>
          </div>
        </section>
      )}
      {error && (
        <p className="sync-error" role="alert">
          {error}
        </p>
      )}
      {saved && (
        <p className="data-status" role="status">
          Session changes saved.
        </p>
      )}

      {!editing && moodSummary}

      {session.puffs.map((p, index) => (
        <section className={'block puff-block' + (editing && removed.includes(p.n) ? ' is-removed' : '')} key={p.n}>
          <div className="puff-block-header">
            <h2 className="block-title">
              Puff {index + 1}
              <span className="block-meta mono">
                {fmtClock(p.startedAt)}
                {p.endedAt ? ` · ${fmtMinutes(p.endedAt - p.startedAt)}` : ''}
              </span>
            </h2>
            {editing && (
              <button
                type="button"
                className={'link' + (removed.includes(p.n) ? '' : ' link-danger')}
                disabled={working}
                aria-label={`${removed.includes(p.n) ? 'Undo deletion of' : 'Delete'} puff ${index + 1}`}
                onClick={() => setRemoved(ns => (ns.includes(p.n) ? ns.filter(n => n !== p.n) : [...ns, p.n]))}
              >
                {removed.includes(p.n) ? 'Undo deletion' : 'Delete puff'}
              </button>
            )}
          </div>
          {editing && removed.includes(p.n) ? (
            <p className="data-copy">Saving removes this puff and its moods and notes.</p>
          ) : (
            <Feed events={[...p.events].sort((a, b) => a.at - b.at)} since={p.startedAt} order="oldest" showClock />
          )}
        </section>
      ))}
      {session.puffs.length === 0 && (
        <p className="feed-empty">
          No puffs in this session. {editing ? 'Resume' : 'Open Edit session and resume'} to start a new puff.
        </p>
      )}

      {editing && moodSummary}
      {editing && (
        <section className="session-actions" aria-label="Session actions">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!canResume || working || removed.length > 0}
            onClick={() => void resume()}
          >
            {pending === 'resume' ? 'Resuming…' : 'Resume session'}
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={working}
            onClick={() => deleteDialog.current?.showModal()}
          >
            Delete session
          </button>
          {!canResume && <p className="data-copy">Finish the active session before resuming this one.</p>}
          {canResume && removed.length > 0 && (
            <p className="data-copy">Save or undo the marked deletions before resuming.</p>
          )}
          <dialog
            ref={deleteDialog}
            className="confirm-dialog"
            aria-labelledby="delete-session-title"
            aria-describedby="delete-session-copy"
          >
            <h2 id="delete-session-title">Delete session?</h2>
            <p id="delete-session-copy">
              This permanently removes the <strong>{session.strain.name}</strong> session from{' '}
              {fmtDate(session.date, { year: true })} at {fmtClock(session.startedAt)} and all its puffs, moods and
              notes. This cannot be undone. Separate backups and exported files stay unchanged.
            </p>
            <div className="data-actions">
              <button type="button" className="btn btn-ghost" onClick={() => deleteDialog.current?.close()}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  deleteDialog.current?.close()
                  onDelete()
                }}
              >
                Delete permanently
              </button>
            </div>
          </dialog>
        </section>
      )}

      {justFinished && !editing && (
        <footer className="detail-foot">
          <button type="button" className="btn btn-primary btn-xl" onClick={onNew}>
            Start a new session
          </button>
        </footer>
      )}
    </div>
  )
}
