import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { MOODS, type Mood } from '../moods'

export function MoodGrid({ counts, onTap }: { counts: Map<string, number>; onTap: (m: Mood) => void }) {
  const [tone, setTone] = useState<Mood['tone'] | null>(null)
  const [placement, setPlacement] = useState({ side: 'bottom', maxHeight: 440 })
  const root = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const id = useId()

  const close = () => {
    setTone(null)
    trigger.current?.focus()
  }

  useLayoutEffect(() => {
    if (!tone) return
    const position = () => {
      const bounds = root.current?.getBoundingClientRect()
      if (!bounds) return
      const viewport = window.visualViewport
      const top = viewport?.offsetTop ?? 0
      const bottom = top + (viewport?.height ?? window.innerHeight)
      const above = Math.max(0, bounds.top - top - 24)
      const below = Math.max(0, bottom - bounds.bottom - 24)
      setPlacement({ side: above > below ? 'top' : 'bottom', maxHeight: Math.max(above, below) })
    }
    position()
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    window.visualViewport?.addEventListener('resize', position)
    window.visualViewport?.addEventListener('scroll', position)
    return () => {
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
      window.visualViewport?.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('scroll', position)
    }
  }, [tone])

  useEffect(() => {
    if (!tone) return
    picker.current?.querySelector<HTMLButtonElement>('.mood')?.focus({ preventScroll: true })
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setTone(null)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [tone])

  return (
    <div className="mood-picker" ref={root}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTone(null)
      }}
      onKeyDown={event => {
        if (tone && event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          close()
        }
      }}>
      <div className="mood-actions" role="group" aria-label="How's your head?">
        {(['positive', 'negative'] as const).map(value => (
          <button key={value} type="button" className={`mood-trigger effect-${value}`}
            aria-expanded={tone === value} aria-controls={tone === value ? id : undefined}
            onClick={event => {
              trigger.current = event.currentTarget
              setTone(tone === value ? null : value)
            }}>
            <span className="mood-trigger-icon" aria-hidden="true">{value === 'positive' ? '👍' : '👎'}</span>
            <span className="mood-trigger-label">{value === 'positive' ? 'Good' : 'Bad'}</span>
          </button>
        ))}
      </div>
      {tone && <div ref={picker} id={id} className={`mood-popover mood-popover-${tone} mood-popover-${placement.side}`}
        style={{ maxHeight: placement.maxHeight }}
        role="region" aria-label={`${tone === 'positive' ? 'Positive' : 'Negative'} emojis`}>
        <div className="mood-popover-head">
          <strong>{tone === 'positive' ? 'Feeling good' : 'Feeling bad'}</strong>
          <button type="button" className="mood-picker-close" aria-label="Close emoji picker" onClick={close}>×</button>
        </div>
        <div className="moods">
      {MOODS.filter(m => m.tone === tone).map(m => {
        const c = counts.get(m.emoji) ?? 0
        return (
          <button
            key={m.emoji}
            type="button"
            className={`mood effect-${m.tone}` + (c > 0 ? ' is-hot' : '')}
            onClick={() => { onTap(m); close() }}
            aria-label={c > 0 ? `${m.label}, tapped ${c} ${c === 1 ? 'time' : 'times'}` : m.label}
          >
            <span className="mood-emoji" aria-hidden="true">{m.emoji}</span>
            <span className="mood-label">{m.label}</span>
            {c > 0 && <span className="mood-count" key={c} aria-hidden="true">{c}</span>}
          </button>
        )
      })}
        </div>
      </div>}
    </div>
  )
}
