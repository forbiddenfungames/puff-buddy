import { useRef, useState, type ChangeEvent } from 'react'
import { Tally } from '../components/Tally'
import { sessionMoods } from '../stats'
import { fmtClock, fmtDate, fmtWords } from '../time'
import type { Session } from '../types'
import { parseImport } from '../useStore'

export function HistoryScreen({
  sessions,
  onOpen,
  onExport,
  onImport,
}: {
  sessions: Session[]
  onOpen: (id: string) => void
  onExport: () => string
  onImport: (list: Session[]) => void
}) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<string | null>(null)

  const exportJSON = () => {
    const blob = new Blob([onExport()], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `puff-tracker-export-${new Date().toISOString().slice(0, 10)}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const importJSON = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const list = parseImport(await file.text())
      onImport(list)
      setStatus(`Imported ${list.length} ${list.length === 1 ? 'session' : 'sessions'}. Duplicates were skipped.`)
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'That file could not be read.')
    }
  }

  const totalPuffs = sessions.reduce((n, s) => n + s.puffs.length, 0)
  const totalGrams = sessions.reduce((n, s) => n + s.grams, 0)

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
            {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'} · {totalPuffs}{' '}
            {totalPuffs === 1 ? 'puff' : 'puffs'} · {Number(totalGrams.toFixed(2))} g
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
                    <span>
                      {s.puffs.length} {s.puffs.length === 1 ? 'puff' : 'puffs'}
                    </span>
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

      <div className="io">
        {sessions.length > 0 && (
          <button type="button" className="btn btn-ghost" onClick={exportJSON}>
            Export JSON
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={() => fileRef.current?.click()}>
          Import JSON
        </button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={importJSON} />
      </div>
      {status && <p className="io-status">{status}</p>}
      <p className="io-note">Everything is stored in this browser only. Export now and then if you care about it.</p>
    </div>
  )
}
