import { MOODS, type Mood } from '../moods'

const GROUPS = [
  { tone: 'positive', label: 'Positive effects' },
  { tone: 'negative', label: 'Negative effects' },
] as const

export function MoodGrid({ counts, onTap }: { counts: Map<string, number>; onTap: (m: Mood) => void }) {
  return (
    <div className="mood-groups" role="group" aria-label="How's your head?">
      {GROUPS.map(group => (
        <fieldset key={group.tone} className={`mood-group effect-${group.tone}`}>
          <legend className="mood-group-label">{group.label}</legend>
          <div className="moods">
            {MOODS.filter(m => m.tone === group.tone).map(m => {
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
        </fieldset>
      ))}
    </div>
  )
}
