import { moodToneClass } from '../moods'
import type { MoodTotal } from '../stats'
import { SearchHighlight } from './SearchHighlight'

export function MoodTotals({ totals, terms }: { totals: MoodTotal[]; terms?: RegExp[] }) {
  if (!totals.length) return null
  return (
    <div className="chips">
      {totals.map(t => (
        <span key={t.emoji} className={`chip chip-count effect-tag ${moodToneClass(t.label)}`}>
          <span aria-hidden="true">
            <SearchHighlight text={t.emoji} terms={terms} />
          </span>{' '}
          <span>
            <SearchHighlight text={t.label} terms={terms} />
          </span>{' '}
          <b>
            <SearchHighlight text={`×${t.count}`} terms={terms} />
          </b>
        </span>
      ))}
    </div>
  )
}
