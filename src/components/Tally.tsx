/** Puff count drawn as tally marks: four strokes and a diagonal strike per five. */
export function Tally({ n, max = 25 }: { n: number; max?: number }) {
  const shown = Math.min(Math.max(0, n), max)
  const groups: number[] = []
  for (let left = shown; left > 0; left -= 5) groups.push(Math.min(5, left))
  const gw = 20
  const width = Math.max(1, groups.length * gw - 4)
  return (
    <span className="tally" aria-label={`${n} ${n === 1 ? 'puff' : 'puffs'}`} role="img">
      <svg width={width} height={14} viewBox={`0 0 ${width} 14`} aria-hidden="true">
        {groups.map((k, gi) => {
          const gx = gi * gw
          const strokes = Math.min(k, 4)
          return (
            <g key={gi} stroke="currentColor" strokeWidth={1.6} strokeLinecap="round">
              {Array.from({ length: strokes }, (_, i) => (
                <line key={i} x1={gx + 1 + i * 4} y1={1} x2={gx + 1 + i * 4} y2={13} />
              ))}
              {k === 5 && <line x1={gx - 1} y1={12} x2={gx + 15} y2={2} />}
            </g>
          )
        })}
      </svg>
      {n > max && <span className="tally-more">+{n - max}</span>}
    </span>
  )
}
