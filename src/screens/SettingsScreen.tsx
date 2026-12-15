import { useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { PrivacySettings, type PrivacyOptions } from '../components/PrivacySettings'
import { UsageAnalyticsSetting } from '../components/UsageAnalytics'
import {
  MAX_IMPORT_BYTES,
  dateStamp,
  downloadFile,
  exportJSON,
  parseImport,
  sessionsToCSV,
  storeSize,
  type ImportedData,
} from '../dataio'
import { copyRich, historyBlocks, toHTML, toMarkdown } from '../readable'
import { noteCount } from '../stats'
import type { Store } from '../types'

type Status = { text: string; error?: boolean }

export function SettingsScreen({
  store,
  onImport,
  synced = false,
  recovery,
  busy,
  privacy,
  saveFailed,
  dataState,
  onRequestJournal,
}: {
  store: Store
  onImport: (
    data: ImportedData,
  ) =>
    | { added: number; skipped: number; closedActive: boolean }
    | Promise<{ added: number; skipped: number; closedActive: boolean }>
  synced?: boolean
  busy: boolean
  recovery?: ReactNode
  privacy: PrivacyOptions
  saveFailed?: boolean
  dataState?: 'loading' | 'cached'
  onRequestJournal?: () => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<Status | null>(null)
  const sessions = store.sessions
  const allSessions = store.active ? [...sessions, store.active] : sessions
  const hasData = allSessions.length > 0
  const totalPuffs = sessions.reduce((n, s) => n + s.puffs.length, 0)
  const totalNotes = sessions.reduce((n, s) => n + noteCount(s), 0)
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

  const doExportJSON = () => {
    downloadFile(`puff-buddy-backup-${dateStamp()}.json`, exportJSON(store), 'application/json')
    setStatus({
      text: `Backup saved with ${plural(allSessions.length, 'session')}${store.active ? ', including the one in progress' : ''}.`,
    })
  }

  const doExportCSV = () => {
    downloadFile(`puff-buddy-${dateStamp()}.csv`, sessionsToCSV(allSessions), 'text/csv;charset=utf-8')
    setStatus({ text: 'CSV downloaded.' })
  }

  const doCopyAll = async () => {
    const blocks = historyBlocks(allSessions)
    const ok = await copyRich(toHTML(blocks), toMarkdown(blocks))
    setStatus(
      ok
        ? { text: `Copied ${plural(allSessions.length, 'session')}.` }
        : { text: 'The clipboard was not available. Download the Markdown file instead.', error: true },
    )
  }

  const doDownloadMarkdown = () => {
    downloadFile(
      `puff-buddy-log-${dateStamp()}.md`,
      toMarkdown(historyBlocks(allSessions)),
      'text/markdown;charset=utf-8',
    )
    setStatus({ text: 'Markdown downloaded.' })
  }

  const doImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('This backup exceeds the 16 MiB import limit.')
      const data = parseImport(await file.text())
      if (data.sessions.length === 0 && !data.active) {
        setStatus({ text: 'That file has no sessions in it.', error: true })
        return
      }
      const r = await onImport(data)
      const parts = [`Added ${plural(r.added, 'session')}.`]
      if (r.skipped > 0) parts.push(`Skipped ${r.skipped} already here.`)
      if (r.closedActive)
        parts.push('The session that was in progress when the file was exported was filed as finished.')
      setStatus({ text: parts.join(' ') })
    } catch (err) {
      setStatus({ text: err instanceof Error ? err.message : 'That file could not be read.', error: true })
    }
  }

  return (
    <div className="settings">
      <h1 className="h-display">Settings</h1>
      <section className="block data" aria-labelledby="data-title">
        <h2 className="block-title" id="data-title">
          Your data
        </h2>
        {onRequestJournal ? (
          <div className="data-group">
            <button type="button" className="btn btn-ghost" onClick={onRequestJournal}>
              Prepare export and view totals
            </button>
          </div>
        ) : (
          <fieldset className="tracker-fields" disabled={dataState === 'loading'}>
            <p className="data-copy">
              {dataState === 'loading'
                ? 'Loading your journal for export…'
                : dataState === 'cached'
                  ? 'Exports include only the records currently available on this device. Reconnect and sync for a complete backup.'
                  : hasData
                    ? `${synced ? 'Your account has' : saveFailed ? 'This tab has' : 'This browser has'} ${plural(sessions.length, 'session')}, ${plural(totalPuffs, 'puff')}, ${plural(totalNotes, 'note')}${store.active ? ', plus the session in progress' : ''}, about ${storeSize(store)}.`
                    : `${synced ? 'Sessions sync with your account.' : saveFailed ? 'Browser storage needs attention.' : 'Guest sessions live in this browser.'} Once you have sessions, export them here or bring a backup in from another device.`}
            </p>

            <div className="data-group">
              <h3 className="data-sub">Readable copy</h3>
              <p className="data-copy">
                For Google Docs, Notes or a journal: a heading per session and puff, one line per mood tap or note.
              </p>
              <div className="data-actions">
                <button type="button" className="btn btn-ghost" onClick={() => void doCopyAll()} disabled={!hasData}>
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
              </div>
            </div>
          </fieldset>
        )}
        <div className="data-group">
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
            Import backup
          </button>
          <input
            ref={fileRef}
            disabled={busy}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={event => void doImport(event)}
          />
        </div>
        {status && (
          <p className={'data-status' + (status.error ? ' is-error' : '')} role="status">
            {status.text}
          </p>
        )}
        <p className="data-note">
          Import merges: sessions already here are kept and new ones are added, so importing the same backup twice is
          safe.
        </p>
        {recovery}
      </section>
      <PrivacySettings options={privacy} busy={privacy.account ? privacy.account.pending : busy} />
      <UsageAnalyticsSetting />
    </div>
  )
}
