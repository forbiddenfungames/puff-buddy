import { MOODS, type Mood } from '../moods'

export function MoodGrid({ counts, onTap }: { counts: Map<string, number>; onTap: (m: Mood) => void }) {
  return (
    <div className="moods" role="group" aria-label="How's your head?">
      {MOODS.map(m => {
        const c = counts.get(m.emoji) ?? 0
        return (
          <button
            key={m.emoji}
            type="button"
            className={'mood' + (c > 0 ? ' is-hot' : '')}
            onClick={() => onTap(m)}
            aria-label={c > 0 ? `${m.label}, tapped ${c} ${c === 1 ? 'time' : 'times'}` : m.label}
          >
            <span className="mood-emoji" aria-hidden="true">
              {m.emoji}
            </span>
            <span className="mood-label">{m.label}</span>
            {c > 0 && (
              <span className="mood-count" key={c} aria-hidden="true">
                {c}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}
