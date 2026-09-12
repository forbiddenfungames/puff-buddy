import { useRef, useState, type ChangeEvent } from 'react'
import { Tally } from '../components/Tally'
import { BudMascot } from '../components/Botanical'
import { dateStamp, downloadFile, exportJSON, parseImport, sessionsToCSV, storeSize, type ImportedData } from '../dataio'
import { copyRich, historyBlocks, toHTML, toMarkdown } from '../readable'
import { noteCount, sessionMoods } from '../stats'
import { moodToneClass } from '../moods'
import { fmtClock, fmtDate, fmtWords } from '../time'
import type { Store } from '../types'

type Status = { text: string; error?: boolean }

export function HistoryScreen({
  store,
  onOpenActive,
  onOpen,
  onEdit,
  onResume,
  onDelete,
  onImport,
  synced = false,
}: {
  store: Store
  onOpenActive: () => void
  onOpen: (id: string) => void
  onEdit: (id: string) => void
  onResume: (id: string) => boolean | Promise<boolean>
  onDelete: (id: string) => void | Promise<void>
  onImport: (data: ImportedData) => { added: number; skipped: number; closedActive: boolean } | Promise<{ added: number; skipped: number; closedActive: boolean }>
  synced?: boolean
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [resuming, setResuming] = useState<string | null>(null)
  const [resumeError, setResumeError] = useState<{ id: string; text: string } | null>(null)
  const deleteButtonRef = useRef<HTMLButtonElement | null>(null)
  const [deleteError, setDeleteError] = useState('')
  const sessions = store.sessions
  const active = store.active

  const allSessions = store.active ? [...sessions, store.active] : sessions
  const hasData = allSessions.length > 0
  const totalPuffs = sessions.reduce((n, s) => n + s.puffs.length, 0)
  const totalNotes = sessions.reduce((n, s) => n + noteCount(s), 0)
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

  const doExportJSON = () => {
    downloadFile(`puff-tracker-backup-${dateStamp()}.json`, exportJSON(store), 'application/json')
    setStatus({ text: `Backup saved with ${plural(allSessions.length, 'session')}${store.active ? ', including the one in progress' : ''}.` })
  }

  const doExportCSV = () => {
    downloadFile(`puff-tracker-${dateStamp()}.csv`, sessionsToCSV(allSessions), 'text/csv;charset=utf-8')
    setStatus({ text: 'CSV saved: one row per mood tap or note, ready for a spreadsheet.' })
  }

  const doCopyAll = async () => {
    const blocks = historyBlocks(allSessions)
    const ok = await copyRich(toHTML(blocks), toMarkdown(blocks))
    setStatus(
      ok
        ? { text: `Copied ${plural(allSessions.length, 'session')}. Paste into Google Docs, Notes or anywhere else; headings and lists come along.` }
        : { text: 'The clipboard was not available. Download the Markdown file instead.', error: true },
    )
  }

  const doDownloadMarkdown = () => {
    downloadFile(`puff-tracker-log-${dateStamp()}.md`, toMarkdown(historyBlocks(allSessions)), 'text/markdown;charset=utf-8')
    setStatus({ text: 'Markdown saved. Google Docs opens it via File, Open, or paste its contents with Edit, Paste from Markdown.' })
  }

  const doImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = parseImport(await file.text())
      if (data.sessions.length === 0 && !data.active) {
        setStatus({ text: 'That file has no sessions in it.', error: true })
        return
      }
      const r = await onImport(data)
      const parts = [`Added ${plural(r.added, 'session')}.`]
      if (r.skipped > 0) parts.push(`Skipped ${r.skipped} already here.`)
      if (r.closedActive) parts.push('The session that was in progress when the file was exported was filed as finished.')
      setStatus({ text: parts.join(' ') })
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'That file could not be read.', error: true })
    }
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
                      <span>{fmtWords(duration)}</span>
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

      <section className="block data" aria-labelledby="data-title">
        <h2 className="block-title" id="data-title">
          Your data
        </h2>
        <p className="data-copy">
          {hasData
            ? `${synced ? 'Your account has' : 'Saved in this browser only:'} ${plural(sessions.length, 'session')}, ${plural(totalPuffs, 'puff')}, ${plural(totalNotes, 'note')}${store.active ? ', plus the session in progress' : ''}, about ${storeSize(store)}.`
            : `${synced ? 'Sessions sync with your account.' : 'Everything lives in this browser only.'} Once you have sessions, export them here or bring a backup in from another device.`}
        </p>

        <div className="data-group">
          <h3 className="data-sub">Readable copy</h3>
          <p className="data-copy">
            For Google Docs, Notes or a journal: a heading per session and puff, one line per mood tap or note.
          </p>
          <div className="data-actions">
            <button type="button" className="btn btn-ghost" onClick={doCopyAll} disabled={!hasData}>
              Copy as text
            </button>
            <button type="button" className="btn btn-ghost" onClick={doDownloadMarkdown} disabled={!hasData}>
              Download Markdown
            </button>
          </div>
        </div>

        <div className="data-group">
          <h3 className="data-sub">Backup and spreadsheets</h3>
          <p className="data-copy">
            The JSON backup is the file Import reads; the CSV has one row per mood tap or note for a spreadsheet.
          </p>
          <div className="data-actions">
            <button type="button" className="btn btn-ghost" onClick={doExportJSON} disabled={!hasData}>
              Export backup (JSON)
            </button>
            <button type="button" className="btn btn-ghost" onClick={doExportCSV} disabled={!hasData}>
              Export spreadsheet (CSV)
            </button>
            <button type="button" className="btn btn-ghost" onClick={() => fileRef.current?.click()}>
              Import backup
            </button>
            <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={doImport} />
          </div>
        </div>

        {status && (
          <p className={'data-status' + (status.error ? ' is-error' : '')} role="status">
            {status.text}
          </p>
        )}
        <p className="data-note">
          Import merges: sessions already here are kept and new ones are added, so importing the same backup twice is safe.
        </p>
      </section>
    </div>
  )
}
