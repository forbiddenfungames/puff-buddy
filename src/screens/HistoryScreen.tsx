import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AppLogo } from '../components/AppLogo'
import { HistoryStatistics } from '../components/HistoryStatistics'
import { LeaflyLink } from '../components/LeaflyLink'
import { MoodTotals } from '../components/MoodTotals'
import { SearchHighlight } from '../components/SearchHighlight'
import { SessionTimeline } from '../components/SessionTimeline'
import { ShareSessionDialog } from '../components/ShareSessionDialog'
import {
  commitHistorySearch, emptyHistorySearch, historyStrainSuggestions, searchHistory,
  searchTerms, sessionSearchIndex, type HistorySearch,
} from '../historySearch'
import type { HistoryTab } from '../navigation'
import { defaultStrainSort, historyStrainName, nextStrainSort, sessionMoods } from '../stats'
import { strainKey } from '../strains'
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

interface SessionListProps {
  store: Store
  strain?: string
  onStrainChange: (strain?: string) => void
  search: HistorySearch
  onSearchChange: (search: HistorySearch) => void
  onOpenActive: () => void
  onEdit: (id: string) => void
}

export function HistoryScreen({ tab = 'sessions', onTabChange, ...list }: SessionListProps & {
  tab?: HistoryTab
  onTabChange: (tab: HistoryTab) => void
}) {
  const id = useId()
  const tabs = useRef<HTMLDivElement>(null)
  const [sort, setSort] = useState(defaultStrainSort)
  useEffect(() => {
    // Returning from Statistics removes the focused row. In-place searches keep input focus.
    if ((list.strain && document.activeElement === document.body) || tabs.current?.contains(document.activeElement)) {
      document.getElementById(`${id}-${tab}`)?.focus({ preventScroll: true })
      tabs.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [id, tab, list.strain])

  return (
    <div className="history">
      <span className="eyebrow">Your little green book</span>
      <h1 className="h-display">History</h1>
      <p className="lede">Past puffs. Patterns. Personal discoveries.</p>
      <div ref={tabs} className="history-tabs" role="tablist" aria-label="History">
        {(['sessions', 'statistics'] as const).map(value => (
          <button key={value} type="button" role="tab" id={`${id}-${value}`} aria-selected={tab === value}
            aria-controls={`${id}-panel`} tabIndex={tab === value ? 0 : -1}
            onClick={() => onTabChange(value)}
            onKeyDown={event => {
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              if (event.key === 'Home') onTabChange('sessions')
              else if (event.key === 'End') onTabChange('statistics')
              else onTabChange(value === 'sessions' ? 'statistics' : 'sessions')
            }}>
            <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              {value === 'sessions' ? <path d="M3 5h.5M7 5h10M3 10h.5M7 10h10M3 15h.5M7 15h10" /> : <path d="M4 16V9m6 7V3m6 13v-5" strokeWidth="3" />}
            </svg>
            {value === 'sessions' ? 'Sessions' : 'Statistics'}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`} tabIndex={tab === 'statistics' ? 0 : undefined}>
        {tab === 'statistics' ? (
          <HistoryStatistics sessions={list.store.sessions} sort={sort}
            onSort={key => setSort(current => nextStrainSort(current, key))}
            onSelectStrain={name => {
              list.onSearchChange(emptyHistorySearch)
              list.onStrainChange(name)
            }} />
        ) : <SessionList {...list} />}
      </div>
    </div>
  )
}

function SessionList({ store, strain, onStrainChange, search, onSearchChange, onOpenActive, onEdit }: SessionListProps) {
  const input = useRef<HTMLInputElement>(null)
  const suggestionList = useRef<HTMLDivElement>(null)
  const { query, filters, emotions } = search
  // Match exactly the finished sessions counted in the selected Statistics row.
  const scope = useMemo(() => {
    if (!strain) return store
    const key = strainKey(strain)
    return { sessions: store.sessions.filter(s => strainKey(historyStrainName(s)) === key), active: null }
  }, [store, strain])
  const filterTerms = useMemo(() => filters.flatMap(searchTerms), [filters])
  const highlightTerms = useMemo(() => searchTerms(query), [query])
  const searching = filterTerms.length > 0 || highlightTerms.length > 0 || emotions.length > 0
  const filtering = searching || !!strain
  const index = useMemo(() => {
    if (!searching) return null
    const entries = new Map(scope.sessions.map(s => [s, sessionSearchIndex(s)]))
    if (scope.active) entries.set(scope.active, sessionSearchIndex(scope.active))
    return entries
  }, [scope, searching])
  const { matches, emotionSuggestions } = useMemo(() => index
    ? searchHistory(index, filterTerms, highlightTerms, emotions)
    : { matches: null, emotionSuggestions: [] }, [index, filterTerms, highlightTerms, emotions])
  const sessions = matches ? scope.sessions.filter(session => matches.has(session)) : scope.sessions
  const active = scope.active && (!matches || matches.has(scope.active)) ? scope.active : null
  const strainSuggestions = strain || !highlightTerms.length ? [] : historyStrainSuggestions(sessions, query)
  const hasSuggestions = strainSuggestions.length > 0 || emotionSuggestions.length > 0
  const hasFilters = !!strain || filters.length > 0 || emotions.length > 0
  const moveSuggestionFocus = (offset: number) => {
    const buttons = Array.from(suggestionList.current?.querySelectorAll('button') ?? [])
    const current = buttons.findIndex(button => button === document.activeElement)
    const target = buttons[current + offset] ?? input.current
    target?.focus()
  }
  const updateSearch = (next: HistorySearch) => {
    onSearchChange(next)
    input.current?.focus()
  }

  return (
    <>
      <div className="history-search" role="search">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="m16 16 5 5" />
        </svg>
        <input ref={input} type="search" className="input" aria-label="Search history"
          placeholder={hasFilters ? 'Search these sessions…' : 'Search strains, moods, notes…'}
          value={query} onChange={e => onSearchChange({ ...search, query: e.target.value })}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'ArrowDown' && hasSuggestions) {
              event.preventDefault()
              moveSuggestionFocus(1)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              onSearchChange(commitHistorySearch(search))
            }
          }} />
        {query && <button type="button" aria-label="Clear search" onClick={() => updateSearch({ ...search, query: '' })}>×</button>}
      </div>
      {hasSuggestions && (
        <div key={query} ref={suggestionList} onKeyDown={event => {
          const next = event.key === 'ArrowDown' || event.key === 'ArrowRight'
          const previous = event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          if (!next && !previous && event.key !== 'Escape') return
          event.preventDefault()
          if (event.key === 'Escape') input.current?.focus()
          else moveSuggestionFocus(next ? 1 : -1)
        }}>
          {emotionSuggestions.length > 0 && (
            <div className="history-suggestions" role="group" aria-label="Matching emotions">
              <span className="eyebrow">Filter by emotion</span>
              {emotionSuggestions.map(emotion => (
                <button type="button" key={emotion.label} aria-label={`Filter by emotion ${emotion.label}`}
                  onClick={() => updateSearch({ ...search, query: '', emotions: [...emotions, emotion] })}>
                  <span aria-hidden="true">+</span>{emotion.emoji} {emotion.label}
                </button>
              ))}
            </div>
          )}
          {strainSuggestions.length > 0 && (
            <div className="history-suggestions" role="group" aria-label="Matching strains">
              <span className="eyebrow">Filter by strain</span>
              {strainSuggestions.map(name => (
                <button type="button" key={name} aria-label={`Filter by strain ${name}`}
                  onClick={() => {
                    updateSearch({ ...search, query: '' })
                    onStrainChange(name)
                  }}>
                  <span aria-hidden="true">+</span>{name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {hasFilters && (
        <div className="history-filters" role="group" aria-label="Active filters">
          {strain && (
            <button type="button" className="history-filter" aria-label={`Clear strain filter for ${strain}`}
              onClick={() => onStrainChange()}>
              <AppLogo size={20} /><span>{strain}</span><span aria-hidden="true">×</span>
            </button>
          )}
          {emotions.map(emotion => (
            <button key={`emotion-${emotion.label}`} type="button" className="history-filter" aria-label={`Clear emotion filter for ${emotion.label}`}
              onClick={() => updateSearch({ ...search, emotions: emotions.filter(value => value !== emotion) })}>
              <span>{emotion.emoji} {emotion.label}</span><span aria-hidden="true">×</span>
            </button>
          ))}
          {filters.map(filter => (
            <button key={filter} type="button" className="history-filter" aria-label={`Clear keyword filter for ${filter}`}
              onClick={() => updateSearch({ ...search, filters: filters.filter(value => value !== filter) })}>
              <span>{filter}</span><span aria-hidden="true">×</span>
            </button>
          ))}
        </div>
      )}
      {active && <SessionCard session={active} terms={highlightTerms} details={matches?.get(active)} onOpenActive={onOpenActive} />}
      {filtering && !active && !sessions.length && (
        <div className="empty" role="status">
          <p className="empty-title">No matching sessions</p>
          <button type="button" className="link" onClick={() => {
            if (strain) onStrainChange()
            updateSearch(emptyHistorySearch)
          }}>Show all sessions</button>
        </div>
      )}
      {!filtering && !sessions.length && (
        <div className="empty">
          <AppLogo size={124} />
          <p className="empty-title">Room to grow.</p>
          <p>{active ? 'Your first session is in progress. Finished sessions land here.' : 'Start one from the New session tab. Finished sessions land here.'}</p>
        </div>
      )}
      {sessions.length > 0 && (
        <div className="cards">
          {sessions.map(s => (
            <SessionCard key={s.id} session={s} terms={highlightTerms} details={matches?.get(s)} onEdit={() => onEdit(s.id)} />
          ))}
        </div>
      )}
    </>
  )
}
