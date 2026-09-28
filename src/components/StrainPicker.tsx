import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { findExact, loadStrains, searchStrains } from '../strains'
import { compareMoods, moodToneClass } from '../moods'
import { TYPE_LABEL, type SessionStrain, type Strain } from '../types'


export function StrainPicker({
  value,
  onChange,
}: {
  value: SessionStrain | null
  onChange: (s: SessionStrain | null) => void
}) {
  const [all, setAll] = useState<Strain[] | null>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0)
  const [visibleCount, setVisibleCount] = useState(8)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    let alive = true
    loadStrains().then(list => {
      if (alive) setAll(list)
    })
    return () => {
      alive = false
    }
  }, [])

  const matches = useMemo(() => (all ? (q.trim() ? searchStrains(all, q, all.length) : all) : []), [all, q])
  const results = matches.slice(0, visibleCount)
  const hasMore = results.length < matches.length
  const exact = useMemo(() => (all && q.trim() ? findExact(all, q) : undefined), [all, q])
  const trimmed = q.trim()
  const showCustom = trimmed.length > 1 && !exact
  const total = results.length + (showCustom ? 1 : 0)

  useEffect(() => {
    setCursor(0)
    setVisibleCount(8)
    if (listRef.current) listRef.current.scrollTop = 0
  }, [q])

  const pick = (s: Strain) => {
    onChange({ name: s.n, type: s.t })
    setQ('')
    setOpen(false)
  }
  const pickCustom = () => {
    onChange({ name: trimmed, type: 'unknown', custom: true })
    setQ('')
    setOpen(false)
  }
  const choose = (i: number) => {
    if (i < results.length) pick(results[i])
    else if (showCustom) pickCustom()
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setOpen(false)
      return
    }
    if (!open || total === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setCursor(c => (c + 1) % total)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setCursor(c => (c - 1 + total) % total)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      choose(cursor)
    }
  }

  if (value) {
    const full = all && !value.custom ? findExact(all, value.name) : undefined
    return (
      <div className="strain-card">
        <div className="strain-card-head">
          <div>
            <div className="strain-name">{value.name}</div>
            <div className="strain-sub">
              <span className={`type-chip type-${value.type}`}>{TYPE_LABEL[value.type]}</span>
              {full && full.r > 0 && <span className="strain-rating">{full.r.toFixed(1)}★ on Leafly</span>}
              {value.custom && <span className="strain-rating">not in the Leafly list</span>}
            </div>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              onChange(null)
              setTimeout(() => inputRef.current?.focus(), 0)
            }}
          >
            Change
          </button>
        </div>
        {full && full.e.length > 0 && (
          <div className="chips">
            {[...full.e].sort((a, b) => compareMoods({ label: a }, { label: b })).map(e => (
              <span key={e} className={`chip effect-tag ${moodToneClass(e)}`}>
                {e}
              </span>
            ))}
          </div>
        )}
        {full && full.f.length > 0 && <div className="strain-flavors">Tastes like {full.f.join(', ').toLowerCase()}.</div>}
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
        placeholder={all ? `Search ${all.length.toLocaleString()} Leafly strains` : 'Loading strains…'}
        value={q}
        onChange={e => {
          setQ(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={onKey}
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={listOpen}
        aria-controls="strain-results"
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
            if (hasMore && list.scrollHeight - list.scrollTop - list.clientHeight < 80) {
              setVisibleCount(count => Math.min(count + 8, matches.length))
            }
          }}
        >
          {all && matches.length > 0 && (
            <li className="picker-empty" role="presentation">
              Showing {results.length} of {matches.length.toLocaleString()} strains.
              {hasMore ? ' Scroll for more.' : ''}
              {!trimmed ? ' Type to search.' : ''}
            </li>
          )}
          {results.map((s, i) => (
            <li
              key={s.n}
              role="option"
              aria-selected={i === cursor}
              className={'picker-row' + (i === cursor ? ' is-active' : '')}
              onMouseDown={e => e.preventDefault()}
              onMouseEnter={() => setCursor(i)}
              onClick={() => pick(s)}
            >
              <span className={`type-dot type-${s.t}`} />
              <span className="picker-name">{s.n}</span>
              <span className="picker-meta">
                {s.t}
                {s.r > 0 ? ` · ${s.r.toFixed(1)}★` : ''}
              </span>
              {s.e.length > 0 && <span className="picker-effects">{[...s.e].sort((a, b) => compareMoods({ label: a }, { label: b })).slice(0, 3).join(', ')}</span>}
            </li>
          ))}
          {showCustom && (
            <li
              role="option"
              aria-selected={cursor === results.length}
              className={'picker-row picker-custom' + (cursor === results.length ? ' is-active' : '')}
              onMouseDown={e => e.preventDefault()}
              onMouseEnter={() => setCursor(results.length)}
              onClick={pickCustom}
            >
              <span className="type-dot type-unknown" />
              <span className="picker-name">Use “{trimmed}” as a custom strain</span>
              <span className="picker-meta">not in list</span>
            </li>
          )}
          {total === 0 && <li className="picker-empty">{all ? 'Keep typing…' : 'Loading strains…'}</li>}
        </ul>
      )}
    </div>
  )
}
