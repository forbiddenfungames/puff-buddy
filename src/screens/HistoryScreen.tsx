import { useRef, useState, type ChangeEvent } from 'react'
import { Tally } from '../components/Tally'
import { dateStamp, downloadFile, exportJSON, parseImport, sessionsToCSV, storeSize, type ImportedData } from '../dataio'
import { copyRich, historyBlocks, toHTML, toMarkdown } from '../readable'
import { noteCount, sessionMoods } from '../stats'
import { fmtClock, fmtDate, fmtWords } from '../time'
import type { Store } from '../types'

type Status = { text: string; error?: boolean }

export function HistoryScreen({
  store,
  onOpen,
  onImport,
}: {
  store: Store
  onOpen: (id: string) => void
  onImport: (data: ImportedData) => { added: number; skipped: number; closedActive: boolean }
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const sessions = store.sessions

  const allSessions = store.active ? [...sessions, store.active] : sessions
  const hasData = allSessions.length > 0
  const totalPuffs = sessions.reduce((n, s) => n + s.puffs.length, 0)
  const totalNotes = sessions.reduce((n, s) => n + noteCount(s), 0)
  const totalGrams = sessions.reduce((n, s) => n + s.grams, 0)

  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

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
      const r = onImport(data)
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
      <h1 className="h-display">History</h1>
      {sessions.length === 0 ? (
        <div className="empty">
          <p className="empty-title">No sessions yet</p>
          <p>Start one from the New session tab. Finished sessions land here.</p>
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
                <button key={s.id} type="button" className="card" onClick={() => onOpen(s.id)}>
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
                        <span key={m.emoji} title={m.label}>
                          {m.emoji} <b>×{m.count}</b>
                        </span>
                      ))}
                    </div>
                  )}
                </button>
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
            ? `Everything lives in this browser only: ${plural(sessions.length, 'session')}, ${plural(totalPuffs, 'puff')}, ${plural(totalNotes, 'note')}${store.active ? ', plus the session in progress' : ''}, about ${storeSize(store)}.`
            : 'Everything lives in this browser only. Once you have sessions, export them here or bring a backup in from another device.'}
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
