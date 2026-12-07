import { useMemo, useRef, useState } from 'react'
import { BudMascot } from '../components/Botanical'
import { LeaflyLink } from '../components/LeaflyLink'
import { MoodTotals } from '../components/MoodTotals'
import { SearchHighlight } from '../components/SearchHighlight'
import { SessionTimeline } from '../components/SessionTimeline'
import { ShareSessionDialog } from '../components/ShareSessionDialog'
import { matchSession, searchTerms, sessionSearchIndex } from '../historySearch'
import { sessionMoods } from '../stats'
import { fmtClock, fmtDate, fmtMinutes } from '../time'
import { TYPE_LABEL, type Session, type Store } from '../types'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function SessionCard({ session, terms, details, onOpenActive, onEdit }: {
  session: Session
  terms: RegExp[]
  details?: string[]
  onOpenActive?: () => void
  onEdit?: () => void
}) {
  const [sharing, setSharing] = useState(false)
  const active = !onEdit
  const notes = session.puffs.flatMap(p => p.events
    .filter(e => e.kind === 'note')
    .map((note, i) => ({ note, key: `${p.n}:${i}:${note.id}` })))
    .sort((a, b) => a.note.at - b.note.at)
  const date = fmtDate(session.date, { year: true })
  const clock = fmtClock(session.startedAt)
  const highlight = (text: string) => <SearchHighlight text={text} terms={terms} />

  return (
    <article className={active ? 'card history-active' : 'card'} aria-label={active ? 'Active session' : undefined}>
      <div className="card-top">
        {active ? (
          <span className="history-active-label"><span className="live-dot" aria-hidden="true" /> <span>{highlight('Active session')}</span></span>
        ) : (
          <div className="card-when">
            <span>{highlight(date)}</span>
            <span className="card-time">
              <span className="mono">
                {highlight(clock)}
                {session.endedAt !== undefined && <> - {highlight(fmtClock(session.endedAt))}</>}
              </span>
              {session.endedAt !== undefined && (
                <>
                  <span className="sep"> · </span>
                  <span>{highlight(fmtMinutes(session.endedAt - session.startedAt))}</span>
                </>
              )}
            </span>
          </div>
        )}
        {onEdit && (
          <div className="card-actions">
            <button type="button" aria-label="Share session" title="Share session" aria-haspopup="dialog" onClick={() => setSharing(true)}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"
                stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 10V1.5m-3 3 3-3 3 3M5 7H3a1 1 0 0 0-1 1v5.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-2" />
              </svg>
            </button>
            <button type="button" aria-label="Edit session" title="Edit session" onClick={onEdit}>
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none"
                stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2.5 10.5 10 3a2.12 2.12 0 0 1 3 3l-7.5 7.5L2 14l.5-3.5ZM8.75 4.25l3 3" />
              </svg>
            </button>
          </div>
        )}
      </div>
      <div className="strain-heading">
        <h2 className="card-strain">{highlight(session.strain.name)}</h2>
        <LeaflyLink strain={session.strain} />
      </div>
      <div className="card-meta">
        <span className={`type-chip type-${session.strain.type}`}>
          <span>{highlight(TYPE_LABEL[session.strain.type])}</span>
        </span>
        <span className="sep">·</span>
        <span>{highlight(plural(session.puffs.length, 'puff'))}{active && ' so far'}</span>
        <span className="sep">·</span>
        <span>{highlight(`${session.grams} g`)}</span>
      </div>
      {details && details.length > 0 && (
        <div className="card-meta">{details.map(text => <span key={text}>{highlight(text)}</span>)}</div>
      )}
      {active && <p className="history-active-started">Started {highlight(date)} at <span className="mono">{highlight(clock)}</span></p>}
      {session.puffs.length > 0 && <SessionTimeline session={session} terms={terms} />}
      <MoodTotals totals={sessionMoods(session)} terms={terms} />
      {notes.length > 0 && (
        <ol className="card-notes" aria-label="Session notes">
          {notes.map(({ note, key }) => (
            <li key={key}>
              <time className="mono" dateTime={new Date(note.at).toJSON() ?? undefined}>{highlight(fmtClock(note.at))}</time>
              <span>{highlight(note.text)}</span>
            </li>
          ))}
        </ol>
      )}
      {onOpenActive && (
        <button type="button" className="link history-active-link" onClick={onOpenActive}>
          Back to active session <span aria-hidden="true">→</span>
        </button>
      )}
      {sharing && <ShareSessionDialog session={session} onClose={() => setSharing(false)} />}
    </article>
  )
}

export function HistoryScreen({ store, query, onQueryChange, onOpenActive, onEdit }: {
  store: Store
  query: string
  onQueryChange: (query: string) => void
  onOpenActive: () => void
  onEdit: (id: string) => void
}) {
  const search = useRef<HTMLInputElement>(null)
  const terms = useMemo(() => searchTerms(query), [query])
  const filtering = terms.length > 0
  const index = useMemo(() => {
    if (!filtering) return null
    const entries = new Map(store.sessions.map(s => [s, sessionSearchIndex(s)]))
    if (store.active) entries.set(store.active, sessionSearchIndex(store.active))
    return entries
  }, [store, filtering])
  const matches = useMemo(() => {
    if (!index) return null
    const results = new Map<Session, string[]>()
    for (const [session, data] of index) {
      const details = matchSession(data, terms)
      if (details) results.set(session, details)
    }
    return results
  }, [index, terms])
  const sessions = matches ? store.sessions.filter(session => matches.has(session)) : store.sessions
  const active = store.active && (!matches || matches.has(store.active)) ? store.active : null
  const counted = filtering && active ? [active, ...sessions] : sessions
  const totalPuffs = counted.reduce((n, s) => n + s.puffs.length, 0)
  const totalGrams = counted.reduce((n, s) => n + s.grams, 0)
  const clear = () => {
    onQueryChange('')
    search.current?.focus()
  }

  return (
    <div className="history">
      <span className="eyebrow">Your little green book</span>
      <h1 className="h-display">History</h1>
      <p className="lede">Past puffs. Patterns. Personal discoveries.</p>
      <div className="history-search" role="search">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="m16 16 5 5" />
        </svg>
        <input ref={search} type="search" className="input" aria-label="Search history" placeholder="Search strains, moods, notes…"
          value={query} onChange={e => onQueryChange(e.target.value)} />
        {query && <button type="button" aria-label="Clear search" onClick={clear}>×</button>}
      </div>
      {counted.length > 0 && (
        <p className="stats" role="status">
          {plural(counted.length, 'session')} · {plural(totalPuffs, 'puff')} · {Number(totalGrams.toFixed(2))} g
        </p>
      )}
      {active && <SessionCard session={active} terms={terms} details={matches?.get(active)} onOpenActive={onOpenActive} />}
      {filtering && !counted.length && (
        <div className="empty" role="status">
          <p className="empty-title">No matching sessions</p>
          <button type="button" className="link" onClick={clear}>Show all sessions</button>
        </div>
      )}
      {!filtering && !sessions.length && (
        <div className="empty">
          <BudMascot />
          <p className="empty-title">Room to grow.</p>
          <p>{active ? 'Your first session is in progress. Finished sessions land here.' : 'Start one from the New session tab. Finished sessions land here.'}</p>
        </div>
      )}
      {sessions.length > 0 && (
        <div className="cards">
          {sessions.map(s => (
            <SessionCard key={s.id} session={s} terms={terms} details={matches?.get(s)} onEdit={() => onEdit(s.id)} />
          ))}
        </div>
      )}
    </div>
  )
}
