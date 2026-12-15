import { moodCounts } from '../stats'
import { compareMoods, moodToneClass } from '../moods'
import { fmtClock, fmtOffset, fmtWords } from '../time'
import type { Puff } from '../types'

export function PuffSummary({ puff, number }: { puff: Puff; number: number }) {
  const counts = moodCounts(puff.events)
  const moods = [...new Map(puff.events.filter(e => e.kind === 'mood').map(e => [e.emoji, e])).values()].sort(
    compareMoods,
  )
  const notes = puff.events.filter(e => e.kind === 'note')

  return (
    <section className="puff-summary appear" aria-labelledby="puff-summary-title">
      <header className="puff-summary-head">
        <div>
          <h2 id="puff-summary-title">Puff {number} recap</h2>
        </div>
        <span className="puff-completed">Completed</span>
      </header>
      <p className="puff-summary-meta">
        <span className="mono">
          {fmtClock(puff.startedAt)}
          {puff.endedAt !== undefined ? ` – ${fmtClock(puff.endedAt)}` : ''}
        </span>
        {puff.endedAt !== undefined && (
          <>
            <span className="sep">·</span>
            <span>{fmtWords(puff.endedAt - puff.startedAt)}</span>
          </>
        )}
      </p>
      <div className="puff-summary-feelings">
        <h3 className="block-title">How you felt</h3>
        {moods.length ? (
          <div className="chips">
            {moods.map(m => (
              <span className={`chip chip-count effect-tag ${moodToneClass(m.label)}`} key={m.emoji}>
                <span aria-hidden="true">{m.emoji}</span> {m.label} <b>×{counts.get(m.emoji)}</b>
              </span>
            ))}
          </div>
        ) : (
          <p className="puff-summary-empty">No moods logged for this puff.</p>
        )}
      </div>
      <div className="puff-summary-notes">
        <h3 className="block-title">
          Notes <span className="block-sub">{notes.length}</span>
        </h3>
        {notes.length ? (
          <ol className="puff-note-list" tabIndex={0} aria-label={`Notes for puff ${number}`}>
            {notes.map(note => (
              <li key={note.id}>
                <time className="mono" dateTime={new Date(note.at).toISOString()} title={fmtClock(note.at)}>
                  {fmtOffset(note.at - puff.startedAt)}
                </time>
                <p>{note.text}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p className="puff-summary-empty">No notes left for this puff.</p>
        )}
      </div>
    </section>
  )
}
