import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { findExact, getStrainSuggestions, loadStrainDetails, loadStrains, strainKey } from '../strains'
import { compareMoods, moodToneClass } from '../moods'
import { TYPE_LABEL, type Session, type SessionStrain, type Strain, type StrainSummary } from '../types'
import { LeaflyLink } from './LeaflyLink'
import { MAX_STRAIN_LENGTH } from '../dataio'

const optionId = (index: number) => `strain-option-${index}`
/** Cursor value for the custom entry, whose position moves as more strains load above it. */
const CUSTOM = -1

export function StrainPicker({
  value,
  onChange,
  sessions,
  loadStrainHistory,
  query: q,
  onQueryChange,
}: {
  value: SessionStrain | null
  onChange: (s: SessionStrain) => void
  sessions: readonly Pick<Session, 'strain'>[]
  loadStrainHistory?: () => Promise<Pick<Session, 'strain'>[]>
  query: string
  onQueryChange: (query: string) => void
}) {
  const [all, setAll] = useState<StrainSummary[] | null>(null)
  const [catalogFailed, setCatalogFailed] = useState(false)
  const [details, setDetails] = useState<Strain>()
  const selectedName = value && !value.custom ? value.name : undefined
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [visibleCount, setVisibleCount] = useState(8)
  const [history, setHistory] = useState<Pick<Session, 'strain'>[] | null>(null)
  const [historyFailed, setHistoryFailed] = useState(false)
  const historyRequest = useRef<Promise<Pick<Session, 'strain'>[]> | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    if (!open || all) return
    let alive = true
    const load = () => {
      setCatalogFailed(false)
      loadStrains().then(
        list => {
          if (alive) setAll(list)
        },
        () => {
          if (alive) setCatalogFailed(true)
        },
      )
    }
    load()
    window.addEventListener('online', load)
    return () => {
      alive = false
      window.removeEventListener('online', load)
    }
  }, [open, all])

  useEffect(() => {
    if (!selectedName) return
    let alive = true
    const load = () => {
      void loadStrainDetails(selectedName).then(
        row => {
          if (alive) setDetails(row)
        },
        () => {
          /* The saved name and type still work offline. */
        },
      )
    }
    load()
    window.addEventListener('online', load)
    return () => {
      alive = false
      window.removeEventListener('online', load)
    }
  }, [selectedName])

  useEffect(() => {
    if (!loadStrainHistory) return
    const read = () => {
      if (!open || historyRequest.current) return
      setHistoryFailed(false)
      const request = loadStrainHistory()
      historyRequest.current = request
      request.then(
        rows => {
          if (historyRequest.current === request) setHistory(rows)
        },
        () => {
          if (historyRequest.current !== request) return
          historyRequest.current = null
          setHistoryFailed(true)
        },
      )
    }
    // An offline query can succeed with only the locally cached strain names.
    const reconnect = () => {
      historyRequest.current = null
      setHistory(null)
      read()
    }
    read()
    window.addEventListener('online', reconnect)
    return () => window.removeEventListener('online', reconnect)
  }, [open, loadStrainHistory])

  const { matches, showCustom } = useMemo(
    () =>
      open
        ? getStrainSuggestions(all ?? [], loadStrainHistory && history ? [...sessions, ...history] : sessions, q)
        : { matches: [], showCustom: false },
    [all, sessions, loadStrainHistory, history, q, open],
  )
  const results = matches.slice(0, visibleCount)
  const hasMore = results.length < matches.length
  const trimmed = q.trim()
  const total = results.length + (showCustom ? 1 : 0)
  const active = cursor !== CUSTOM ? cursor : showCustom ? results.length : 0

  useEffect(() => {
    setCursor(0)
    setVisibleCount(8)
    if (listRef.current) listRef.current.scrollTop = 0
  }, [q])

  const pick = (strain: SessionStrain) => {
    onChange(strain)
    setOpen(false)
  }
  const pickCustom = () => pick({ name: trimmed, type: 'unknown', custom: true })
  const choose = (i: number) => {
    if (i < results.length) pick(results[i].strain)
    else if (showCustom) pickCustom()
  }

  const moveTo = (i: number) => {
    setCursor(i === results.length ? CUSTOM : i)
    document.getElementById(optionId(i))?.scrollIntoView({ block: 'nearest' })
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (!open || total === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      moveTo((active + 1) % total)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      moveTo((active - 1 + total) % total)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(active)
    }
  }

  const full = selectedName && details && strainKey(details.n) === strainKey(selectedName) ? details : undefined
  const summary = useMemo(
    () => full ?? (all && selectedName ? findExact(all, selectedName) : undefined),
    [all, selectedName, full],
  )

  if (value) {
    return (
      <div className="strain-card">
        <div className="strain-card-head">
          <div>
            <div className="strain-heading">
              <div className="strain-name">{value.name}</div>
              <LeaflyLink strain={value} />
            </div>
            <div className="strain-sub">
              <span className={`type-chip type-${value.type}`}>{TYPE_LABEL[value.type]}</span>
              {summary && summary.r > 0 && <span className="strain-rating">{summary.r.toFixed(1)}★ on Leafly</span>}
              {value.custom && <span className="strain-rating">manually added</span>}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              onQueryChange('')
              setTimeout(() => inputRef.current?.focus(), 0)
            }}
          >
            Change
          </button>
        </div>
        {summary && summary.e.length > 0 && (
          <div className="chips">
            {[...summary.e]
              .sort((a, b) => compareMoods({ label: a }, { label: b }))
              .map(e => (
                <span key={e} className={`chip effect-tag ${moodToneClass(e)}`}>
                  {e}
                </span>
              ))}
          </div>
        )}
        {full && full.f.length > 0 && (
          <div className="strain-flavors">Tastes like {full.f.join(', ').toLowerCase()}.</div>
        )}
        {full?.d && <p className="strain-blurb">{full.d}</p>}
      </div>
    )
  }

  const listOpen = open

  return (
    <div className="picker">
      <input
        ref={inputRef}
        className="input"
        type="text"
        maxLength={MAX_STRAIN_LENGTH}
        placeholder={all ? `Search ${all.length.toLocaleString()} Leafly strains` : 'Search Leafly strains'}
        value={q}
        onChange={e => {
          onQueryChange(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKey}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={listOpen}
        aria-controls="strain-results"
        aria-activedescendant={listOpen && active < total ? optionId(active) : undefined}
        aria-autocomplete="list"
        aria-label="Strain"
      />
      {listOpen && (
        <ul
          ref={listRef}
          className="picker-results"
          id="strain-results"
          role="listbox"
          onMouseDown={e => e.preventDefault()}
          onScroll={e => {
            const list = e.currentTarget
            // Loading more would push a highlighted custom entry out of view.
            if (hasMore && cursor !== CUSTOM && list.scrollHeight - list.scrollTop - list.clientHeight < 80) {
              setVisibleCount(count => Math.min(count + 8, matches.length))
            }
          }}
        >
          {loadStrainHistory && !history && (
            <li className="picker-empty" role="presentation">
              <span role="status">
                {historyFailed
                  ? 'Saved strains couldn’t load. Reopen the picker to try again.'
                  : 'Loading saved strains…'}
              </span>
            </li>
          )}
          {matches.length > 0 && (
            <li className="picker-empty" role="presentation">
              Showing {results.length} of {matches.length.toLocaleString()} strains.
              {hasMore ? ' Scroll for more.' : ''}
              {!trimmed ? ' Type to search.' : ''}
            </li>
          )}
          {results.map(({ strain, leafly }, i) => (
            <li
              key={strain.name}
              id={optionId(i)}
              role="option"
              aria-selected={i === active}
              className={'picker-row' + (i === active ? ' is-active' : '')}
              onMouseDown={e => e.preventDefault()}
              onMouseMove={() => setCursor(i)}
              onClick={() => pick(strain)}
            >
              <span className={`type-dot type-${strain.type}`} />
              <span className="picker-name">{strain.name}</span>
              <span className="picker-meta">
                {strain.type === 'unknown' && strain.custom ? 'saved custom' : strain.type}
                {strain.custom && strain.type !== 'unknown' ? ' · custom' : ''}
                {leafly && leafly.r > 0 ? ` · ${leafly.r.toFixed(1)}★` : ''}
              </span>
              {leafly && leafly.e.length > 0 && (
                <span className="picker-effects">
                  {[...leafly.e]
                    .sort((a, b) => compareMoods({ label: a }, { label: b }))
                    .slice(0, 3)
                    .join(', ')}
                </span>
              )}
            </li>
          ))}
          {showCustom && (
            <li
              id={optionId(results.length)}
              role="option"
              aria-selected={active === results.length}
              className={'picker-row picker-custom' + (active === results.length ? ' is-active' : '')}
              onMouseDown={e => e.preventDefault()}
              onMouseMove={() => setCursor(CUSTOM)}
              onClick={pickCustom}
            >
              <span className="type-dot type-unknown" />
              <span className="picker-name">Use “{trimmed}” as a custom strain</span>
              <span className="picker-meta">not in list</span>
            </li>
          )}
          {total === 0 && (
            <li className="picker-empty">
              {all ? 'Keep typing…' : catalogFailed ? 'Catalog unavailable. Type a custom strain.' : 'Loading strains…'}
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
