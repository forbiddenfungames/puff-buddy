import { useMemo } from 'react'
import { formatTotalGrams } from '../grams'
import { historyStats, sortStrains, type SessionTotals, type StrainSort } from '../stats'
import { fmtMinutes } from '../time'
import type { Session } from '../types'
import { AppLogo } from './AppLogo'

const metrics = [
  { key: 'sessions', label: 'Sessions' },
  { key: 'puffs', label: 'Puffs' },
  { key: 'grams', label: 'Grams' },
  { key: 'durationMs', label: 'Total time' },
  { key: 'positive', label: 'Positive moods' },
  { key: 'negative', label: 'Negative moods' },
  { key: 'notes', label: 'Notes' },
] as const
const columns = [{ key: 'name', label: 'Strain' }, ...metrics] as const

function value(totals: SessionTotals, key: keyof SessionTotals) {
  if (key === 'durationMs') return totals.durationMs ? fmtMinutes(totals.durationMs) : '0m'
  if (key === 'grams') return formatTotalGrams(totals.grams)
  return totals[key].toLocaleString('en')
}

function toneClass(key: StrainSort['key']) {
  return key === 'positive' || key === 'negative' ? `effect-${key}` : undefined
}

export function HistoryStatistics({
  sessions,
  sort,
  onSort,
  onSelectStrain,
  cached = false,
}: {
  sessions: Session[]
  sort: StrainSort
  onSort: (key: StrainSort['key']) => void
  onSelectStrain: (name: string) => void
  cached?: boolean
}) {
  const { total, strains } = useMemo(() => historyStats(sessions), [sessions])
  const rows = useMemo(() => sortStrains(strains, sort), [strains, sort])
  if (!sessions.length) {
    return (
      <div className="empty">
        <AppLogo size={124} />
        <h2 className="empty-title">No statistics yet</h2>
        <p>
          {cached
            ? 'Reconnect to load all finished sessions.'
            : 'Finish your first session to see your totals and a breakdown by strain.'}
        </p>
      </div>
    )
  }

  return (
    <>
      <section className="history-totals">
        <header>
          <h2 className="block-title">{cached ? 'Cached totals' : 'All-time totals'}</h2>
          <span>{cached ? 'Finished sessions available on this device' : 'Finished sessions only'}</span>
        </header>
        <dl>
          {metrics.map(({ key, label }) => (
            <div key={key} className={toneClass(key)}>
              <dt>{label}</dt>
              <dd>{value(total, key)}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="strain-stats">
        <h2 className="block-title">
          By strain <span className="mono">{strains.length}</span>
        </h2>
        <table aria-label="Statistics by strain">
          <thead>
            <tr>
              {columns.map(({ key, label }) => (
                <th
                  key={key}
                  scope="col"
                  className={toneClass(key)}
                  aria-sort={sort.key === key ? sort.direction : undefined}
                >
                  <button type="button" onClick={() => onSort(key)}>
                    <span>{label}</span>
                    {sort.key === key && (
                      <svg
                        aria-hidden="true"
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M7 2v10m-4-4 4 4 4-4" />
                      </svg>
                    )}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(strain => (
              <tr key={strain.name}>
                <th scope="row">
                  <button
                    type="button"
                    className="strain-link"
                    aria-label={`Show sessions for ${strain.name}`}
                    onClick={() => onSelectStrain(strain.name)}
                  >
                    {strain.name}
                  </button>
                </th>
                {metrics.map(({ key, label }) => (
                  <td key={key} className={toneClass(key)} data-label={label}>
                    {value(strain, key)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  )
}
