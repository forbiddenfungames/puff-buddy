import type { CSSProperties } from 'react'
import { fmtTimer } from '../time'

/** How long the glow takes to fade from fresh to dim. */
const FADE_MS = 15 * 60 * 1000

/**
 * The puff timer. The glow is brightest right after a puff and cools over
 * fifteen minutes, so the warmth itself tells you how fresh the last puff is.
 */
export function Ember({ n, startedAt, now }: { n: number; startedAt: number; now: number }) {
  const elapsed = now - startedAt
  const heat = Math.max(0, Math.min(1, 1 - elapsed / FADE_MS))
  const style = { '--glow': (0.22 + 0.78 * heat).toFixed(3) } as CSSProperties
  return (
    <div className="ember" style={style}>
      <div className="ember-glow" aria-hidden="true" />
      <div className="ember-core" key={n}>
        <div className="ember-label">Puff</div>
        <div className="ember-num">{n}</div>
        <div className="ember-time" role="timer" aria-label="Time since this puff">
          {fmtTimer(elapsed)}
        </div>
      </div>
    </div>
  )
}
