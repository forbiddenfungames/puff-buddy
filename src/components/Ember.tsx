import type { CSSProperties } from 'react'
import { useElapsedTime } from '../useElapsedTime'
import { fmtTimer } from '../time'
import { AppLogo } from './AppLogo'

/** How long the glow takes to fade from fresh to dim. */
const FADE_MS = 15 * 60 * 1000

/**
 * The puff timer. The glow is brightest right after a puff and cools over
 * fifteen minutes, so the warmth itself tells you how fresh the last puff is.
 */
export function Ember({ n, startedAt, endedAt }: { n: number; startedAt: number; endedAt?: number }) {
  const elapsed = useElapsedTime(startedAt, 1000, endedAt)
  const heat = Math.max(0, Math.min(1, 1 - elapsed / FADE_MS))
  const style = { '--glow': (0.22 + 0.78 * heat).toFixed(3) } as CSSProperties
  return (
    <div className={'ember' + (endedAt !== undefined ? ' is-ended' : '')} style={style}>
      <div className="ember-glow" aria-hidden="true" />
      <AppLogo className="ember-leaf" size={55} />
      <div className="ember-core" key={n}>
        <div className="ember-label">Puff</div>
        <div className="ember-num">{n}</div>
        <div
          className="ember-time"
          role={endedAt === undefined ? 'timer' : undefined}
          aria-label={endedAt === undefined ? 'Time since this puff' : 'Puff duration'}
        >
          {fmtTimer(elapsed)}
        </div>
      </div>
      <span className="ember-caption">{endedAt === undefined ? 'a moment to check in' : 'a moment remembered'}</span>
    </div>
  )
}
