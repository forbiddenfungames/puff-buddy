import { useEffect, useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { Puff } from '../types'
import { Ember } from './Ember'

/** Native touch scrolling and snapping, with a mouse drag equivalent. */
export function PuffCarousel({
  puffs,
  selectedN,
  onSelect,
}: {
  puffs: Puff[]
  selectedN: number
  onSelect: (n: number) => void
}) {
  const track = useRef<HTMLDivElement>(null)
  const items = useRef(new Map<number, HTMLButtonElement>())
  const scrollTimer = useRef<ReturnType<typeof setTimeout>>()
  const visualFrame = useRef<number>()
  const drag = useRef<{ id: number; x: number; left: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)
  const initialized = useRef(false)
  const selection = useRef(selectedN)
  selection.current = selectedN
  const active = puffs[puffs.length - 1]
  const selectedIndex = puffs.findIndex(p => p.n === selectedN)

  const updateProximity = () => {
    const el = track.current
    if (!el) return
    const middle = el.scrollLeft + el.clientWidth / 2
    // Measure the fixed slots, so scaling the artwork never changes its distance.
    const distances = [...items.current.values()].map(item => {
      const distance = (item.offsetLeft + item.offsetWidth / 2 - middle) / item.offsetWidth
      return { item, proximity: Math.exp(-distance * distance) }
    })
    distances.forEach(({ item, proximity }) => {
      item.style.setProperty('--puff-proximity', proximity.toFixed(4))
    })
  }

  const scheduleProximity = () => {
    if (visualFrame.current !== undefined) return
    visualFrame.current = requestAnimationFrame(() => {
      visualFrame.current = undefined
      updateProximity()
    })
  }

  const center = (n: number, animate = true) => {
    const el = track.current
    const item = items.current.get(n)
    if (!el || !item) return
    const left = item.offsetLeft + item.offsetWidth / 2 - el.clientWidth / 2
    const smooth = animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    clearTimeout(scrollTimer.current)
    // Keep native snapping off until the smooth scroll has actually finished.
    // Restoring it at pointer-up would jump to a snap point before scrollTo runs.
    el.classList.add('is-settling')
    if (smooth && Math.abs(el.scrollLeft - left) > 1) {
      el.scrollTo({ left, behavior: 'smooth' })
    } else {
      el.scrollTo({ left, behavior: 'instant' })
      el.classList.remove('is-settling')
    }
  }

  const nearest = () => {
    const el = track.current
    if (!el) return selectedN
    const middle = el.scrollLeft + el.clientWidth / 2
    let closest = selectedN
    let distance = Infinity
    items.current.forEach((item, n) => {
      const delta = Math.abs(item.offsetLeft + item.offsetWidth / 2 - middle)
      if (delta < distance) {
        closest = n
        distance = delta
      }
    })
    return closest
  }

  useLayoutEffect(() => {
    center(selectedN, initialized.current)
    updateProximity()
    initialized.current = true
  }, [selectedN, puffs.length])

  useEffect(() => {
    const el = track.current
    if (!el) return
    const observer = new ResizeObserver(() => {
      center(selection.current, el.classList.contains('is-settling'))
      updateProximity()
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      clearTimeout(scrollTimer.current)
      if (visualFrame.current !== undefined) cancelAnimationFrame(visualFrame.current)
      visualFrame.current = undefined
    }
  }, [])

  const select = (n: number, focus = false) => {
    onSelect(n)
    center(n)
    if (focus) items.current.get(n)?.focus({ preventScroll: true })
  }

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    let index = selectedIndex
    if (e.key === 'ArrowLeft') index -= 1
    else if (e.key === 'ArrowRight') index += 1
    else if (e.key === 'Home') index = 0
    else if (e.key === 'End') index = puffs.length - 1
    else return
    e.preventDefault()
    select(puffs[Math.max(0, Math.min(puffs.length - 1, index))].n, true)
  }

  const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
    const gesture = drag.current
    if (!gesture || gesture.id !== e.pointerId) return
    const n = nearest()
    drag.current = null
    if (gesture.moved) select(n)
    e.currentTarget.classList.remove('is-dragging')
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  return (
    <section className="puff-carousel" aria-label="Puffs in this session" aria-roledescription="carousel">
      <div className="puff-orbit">
        <div
          className="puff-track"
          ref={track}
          role="group"
          aria-label="Select a puff. Use the left and right arrow keys to browse."
          onKeyDown={onKeyDown}
          onScroll={() => {
            scheduleProximity()
            clearTimeout(scrollTimer.current)
            scrollTimer.current = setTimeout(() => {
              if (drag.current) return
              const n = nearest()
              const el = track.current
              const item = items.current.get(n)
              if (el?.classList.contains('is-settling') && item) {
                const left = item.offsetLeft + item.offsetWidth / 2 - el.clientWidth / 2
                if (Math.abs(el.scrollLeft - left) > 1) {
                  // A new gesture may interrupt the glide between snap points.
                  center(n)
                  return
                }
                el.classList.remove('is-settling')
              }
              onSelect(n)
            }, 140)
          }}
          onPointerDown={e => {
            suppressClick.current = false
            if (e.currentTarget.classList.contains('is-settling')) {
              e.currentTarget.scrollTo({ left: e.currentTarget.scrollLeft, behavior: 'instant' })
            }
            if (e.pointerType !== 'mouse' || e.button !== 0) return
            drag.current = { id: e.pointerId, x: e.clientX, left: e.currentTarget.scrollLeft, moved: false }
          }}
          onPointerMove={e => {
            const gesture = drag.current
            if (!gesture || gesture.id !== e.pointerId) return
            const delta = e.clientX - gesture.x
            if (!gesture.moved && Math.abs(delta) < 6) return
            gesture.moved = true
            suppressClick.current = true
            e.currentTarget.classList.add('is-dragging')
            e.currentTarget.setPointerCapture(e.pointerId)
            e.currentTarget.scrollLeft = gesture.left - delta
            e.preventDefault()
          }}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onLostPointerCapture={finishDrag}
          onPointerLeave={() => {
            if (!drag.current?.moved) drag.current = null
          }}
          onClickCapture={e => {
            if (!suppressClick.current) return
            e.preventDefault()
            e.stopPropagation()
            suppressClick.current = false
          }}
          onDragStart={e => e.preventDefault()}
        >
          {puffs.map((p, index) => (
            <button
              type="button"
              key={p.n}
              ref={el => {
                if (el) items.current.set(p.n, el)
                else items.current.delete(p.n)
              }}
              className={
                'puff-orb' + (p.n === selectedN ? ' is-selected' : '') + (p.n === active.n ? ' is-active' : '')
              }
              aria-label={`Puff ${index + 1}, ${p.n === active.n ? 'active' : 'completed'}`}
              aria-pressed={p.n === selectedN}
              aria-controls="puff-detail"
              tabIndex={p.n === selectedN ? 0 : -1}
              onClick={() => select(p.n)}
            >
              <span className="puff-orb-art" aria-hidden="true">
                <Ember n={index + 1} startedAt={p.startedAt} endedAt={p.endedAt ?? puffs[index + 1]?.startedAt} />
              </span>
              <span className="puff-orb-status">
                {p.n === active.n ? (
                  <>
                    <span className="live-dot" /> Active
                  </>
                ) : (
                  'Completed'
                )}
              </span>
            </button>
          ))}
        </div>
        {puffs.length > 1 && (
          <>
            <button
              type="button"
              className="puff-nav puff-nav-prev"
              aria-label="Previous puff"
              disabled={selectedIndex === 0}
              onClick={() => select(puffs[selectedIndex - 1].n)}
            >
              <span aria-hidden="true">←</span>
            </button>
            <button
              type="button"
              className="puff-nav puff-nav-next"
              aria-label="Next puff"
              disabled={selectedIndex === puffs.length - 1}
              onClick={() => select(puffs[selectedIndex + 1].n)}
            >
              <span aria-hidden="true">→</span>
            </button>
          </>
        )}
      </div>
      {puffs.length > 1 && (
        <div className="puff-navigation">
          <p className="puff-position" role="status">
            Puff {selectedIndex + 1} of {puffs.length}
          </p>
          {selectedN === active.n ? (
            <p className="puff-swipe-hint">Drag or swipe to revisit a puff</p>
          ) : (
            <button type="button" className="btn puff-return" onClick={() => select(active.n, true)}>
              <span className="live-dot" aria-hidden="true" /> Back to active puff <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      )}
    </section>
  )
}
