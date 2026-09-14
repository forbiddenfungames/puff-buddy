import { useRef, useState } from 'react'
import { Tally } from '../components/Tally'
import { BudMascot } from '../components/Botanical'
import { sessionMoods } from '../stats'
import { moodToneClass } from '../moods'
import { fmtClock, fmtDate, fmtMinutes } from '../time'
import type { Store } from '../types'

export function HistoryScreen({
  store,
  onOpenActive,
  onOpen,
  onEdit,
  onResume,
  onDelete,
}: {
  store: Store
  onOpenActive: () => void
  onOpen: (id: string) => void
  onEdit: (id: string) => void
  onResume: (id: string) => boolean | Promise<boolean>
  onDelete: (id: string) => void | Promise<void>
}) {
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [resuming, setResuming] = useState<string | null>(null)
  const [resumeError, setResumeError] = useState<{ id: string; text: string } | null>(null)
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const sessions = store.sessions
  const active = store.active

  const totalPuffs = sessions.reduce((n, s) => n + s.puffs.length, 0)
  const totalGrams = sessions.reduce((n, s) => n + s.grams, 0)

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

  const cancelDelete = () => {
    setConfirmDelete(null)
    setDeleteError('')
    deleteButtonRef.current?.focus()
  }

  const doDelete = async (id: string) => {
    if (deleting || confirmDelete !== id) return
    setDeleting(true)
    setDeleteError('')
    try {
      await onDelete(id)
      setConfirmDelete(null)
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'This session could not be deleted. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  const doResume = async (id: string) => {
    if (resuming || store.active) return
    setResuming(id)
    setResumeError(null)
    try {
      if (!await onResume(id)) throw new Error('The session could not be resumed. Check your connection and try again.')
    } catch (err) {
      setResumeError({ id, text: err instanceof Error ? err.message : 'The session could not be resumed.' })
    } finally { setResuming(null) }
  }

  return (
    <div className="history">
      <span className="eyebrow">Your little green book</span>
      <h1 className="h-display">History</h1>
      <p className="lede">Past puffs. Patterns. Personal discoveries.</p>
      {active && (
        <article className="card history-active" aria-label="Active session">
          <button type="button" className="card-open" onClick={onOpenActive}>
            <div className="history-active-label">
              <span className="live-dot" aria-hidden="true" /> Active session
            </div>
            <div className="card-strain">
              <span className={`type-dot type-${active.strain.type}`} />
              {active.strain.name}
            </div>
            <div className="card-meta">
              <Tally n={active.puffs.length} />
              <span>{plural(active.puffs.length, 'puff')} so far</span>
              <span className="sep">·</span>
              <span>{active.grams} g</span>
            </div>
            <p className="history-active-started">
              Started {fmtDate(active.date, { year: true })} at <span className="mono">{fmtClock(active.startedAt)}</span>
            </p>
            <span className="history-active-link">Back to active session <span aria-hidden="true">→</span></span>
          </button>
        </article>
      )}
      {sessions.length === 0 ? (
        <div className="empty">
          <BudMascot />
          <p className="empty-title">Room to grow.</p>
          <p>{active ? 'Your first session is in progress. Finished sessions land here.' : 'Start one from the New session tab. Finished sessions land here.'}</p>
        </div>
      ) : (
        <>
          <p className="stats">
            {plural(sessions.length, 'session')} · {plural(totalPuffs, 'puff')} · {Number(totalGrams.toFixed(2))} g
          </p>
          <div className="cards">
            {sessions.map(s => {
              const moods = sessionMoods(s).slice(0, 4)
              const duration = (s.endedAt ?? s.startedAt) - s.startedAt
              return (
                <article key={s.id} className="card">
                  <button type="button" className="card-open" onClick={() => onOpen(s.id)}>
                    <div className="card-top">
                      <span>{fmtDate(s.date, { year: true })}</span>
                      <span className="mono">{fmtClock(s.startedAt)}</span>
                    </div>
                    <div className="card-strain">
                      <span className={`type-dot type-${s.strain.type}`} />
                      {s.strain.name}
                    </div>
                    <div className="card-meta">
                      <Tally n={s.puffs.length} />
                      <span>{plural(s.puffs.length, 'puff')}</span>
                      <span className="sep">·</span>
                      <span>{s.grams} g</span>
                      <span className="sep">·</span>
                      <span>{fmtMinutes(duration)}</span>
                    </div>
                    {moods.length > 0 && (
                      <div className="card-moods">
                        {moods.map(m => (
                          <span key={m.emoji} title={m.label} className={`effect-tag ${moodToneClass(m.label)}`}>
                            {m.emoji} <b>×{m.count}</b>
                          </span>
                        ))}
                      </div>
                    )}
                  </button>
                  <div className="card-actions">
                    <button type="button" className="btn btn-secondary btn-sm" disabled={!!store.active || !!resuming || deleting}
                      onClick={() => void doResume(s.id)}>
                      {resuming === s.id ? 'Resuming…' : 'Resume session'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={!!resuming || deleting} onClick={() => onEdit(s.id)}>
                      Edit session
                    </button>
                    <button
                      type="button"
                      className="link link-danger card-delete"
                      aria-label={`Delete ${s.strain.name} session from ${fmtDate(s.date, { year: true })} at ${fmtClock(s.startedAt)}`}
                      aria-expanded={confirmDelete === s.id}
                      disabled={deleting || !!resuming}
                      onClick={e => {
                        deleteButtonRef.current = e.currentTarget
                        setDeleteError('')
                        setConfirmDelete(confirmDelete === s.id ? null : s.id)
                      }}
                    >
                      Delete session
                    </button>
                  </div>
                  {store.active && <p className="card-action-hint">Finish the active session before resuming this one.</p>}
                  {resumeError?.id === s.id && <p className="card-action-hint sync-error" role="alert">{resumeError.text}</p>}
                  {confirmDelete === s.id && (
                    <div
                      className="delete-confirmation"
                      role="group"
                      aria-label="Confirm session deletion"
                      aria-busy={deleting}
                      onKeyDown={e => {
                        if (e.key === 'Escape' && !deleting) {
                          e.preventDefault()
                          cancelDelete()
                        }
                      }}
                    >
                      <p>
                        Delete <strong>{s.strain.name}</strong> from {fmtDate(s.date, { year: true })} at {fmtClock(s.startedAt)}?
                        {' '}This removes the session and all its puffs, moods and notes. This cannot be undone.
                      </p>
                      <div className="data-actions">
                        <button type="button" className="btn btn-ghost btn-sm" onClick={cancelDelete} disabled={deleting} autoFocus>
                          Cancel
                        </button>
                        <button type="button" className="btn btn-danger btn-sm" onClick={() => void doDelete(s.id)} disabled={deleting}>
                          {deleting ? 'Deleting…' : 'Delete permanently'}
                        </button>
                      </div>
                      {deleteError && <p className="sync-error" role="alert">{deleteError}</p>}
                    </div>
                  )}
                </article>
              )
            })}
          </div>
        </>
      )}

    </div>
  )
}
