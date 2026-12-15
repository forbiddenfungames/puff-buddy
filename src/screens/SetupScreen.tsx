import { useMemo, useState } from 'react'
import { AppLogo } from '../components/AppLogo'
import { StrainPicker } from '../components/StrainPicker'
import { formatGrams, parseGrams } from '../grams'
import { loadSetupDraft, saveSetupDraft, type SetupDraft } from '../setupDraft'
import type { Session, SessionStrain } from '../types'
import type { StartInput } from '../sessionRules'
import { useToday } from '../useToday'

const PRESETS = [0.25, 0.5, 1, 1.5, 2]

export function SetupScreen({
  onStart,
  sessions,
  loadStrainHistory,
  userId,
}: {
  onStart: (input: StartInput) => void
  sessions: readonly Session[]
  loadStrainHistory?: () => Promise<{ strain: SessionStrain }[]>
  userId?: string
}) {
  const today = useToday()
  /** Null follows the current day until the user edits the field. */
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const date = pickedDate ?? today
  const [draft, setDraft] = useState<SetupDraft>(() => loadSetupDraft(userId))
  const update = (edits: Partial<SetupDraft>) => {
    setDraft(previous => ({ ...previous, ...edits }))
    saveSetupDraft(edits, userId)
  }
  const { grams, strain: lastStrain, query } = draft
  const strain = query === null ? lastStrain : null
  const setStrain = (strain: SessionStrain) => update({ strain, query: null })
  const suggestions = useMemo(
    () => (lastStrain?.custom ? [{ strain: lastStrain }, ...sessions] : sessions),
    [lastStrain, sessions],
  )
  const g = parseGrams(grams)
  const presets = g !== null && !PRESETS.includes(g) ? [...PRESETS, g].sort((a, b) => a - b) : PRESETS
  const valid = !!strain && !!date && g !== null
  const invalidGrams = grams !== '' && g === null

  return (
    <div className="setup-layout">
      <section className="setup-intro" aria-labelledby="welcome-title">
        <span className="eyebrow">
          <span className="tiny-spark" aria-hidden="true">
            ✳
          </span>{' '}
          Your cannabis journal
        </span>
        <h1 className="hero-title" id="welcome-title">
          What was that strain called <span>again?</span>
        </h1>
        <p className="hero-copy">Jot down what you tried, how much you used, and how it felt.</p>
        <div className="mascot-scene">
          <img src="./mascot.webp" alt="" width={230} height={230} draggable={false} />
          <span className="mascot-sticker">I’m just the leaf.</span>
        </div>
      </section>

      <form
        className="setup"
        onSubmit={e => {
          e.preventDefault()
          if (valid && strain) onStart({ date, strain, grams: g })
        }}
      >
        <div className="setup-heading">
          <h2 className="h-display">New session</h2>
          <AppLogo size={48} />
        </div>

        <label className="field">
          <span className="field-label">Date</span>
          <input
            className="input input-mono"
            type="date"
            value={date}
            onChange={e => setPickedDate(e.target.value)}
            required
          />
        </label>

        <div className="field">
          <span className="field-label" id="strain-label">
            Strain
          </span>
          <StrainPicker
            key={userId}
            value={strain}
            onChange={setStrain}
            sessions={suggestions}
            loadStrainHistory={loadStrainHistory}
            query={query ?? ''}
            onQueryChange={query => update({ query })}
          />
          {!strain && lastStrain && (
            <button type="button" className="link field-link" onClick={() => setStrain(lastStrain)}>
              Use {lastStrain.name} again
            </button>
          )}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="session-grams">
            Total grams
          </label>
          <div className="grams">
            <input
              id="session-grams"
              className="input input-mono"
              type="text"
              inputMode="decimal"
              placeholder="0.5"
              value={grams}
              onChange={e => update({ grams: e.target.value })}
              required
              aria-invalid={invalidGrams}
              aria-describedby={invalidGrams ? 'setup-hint' : undefined}
            />
            <span className="grams-unit">g</span>
          </div>
          <div className="grams-presets" role="group" aria-label="Common amounts">
            {presets.map(v => (
              <button
                key={v}
                type="button"
                className={'preset' + (g === v ? ' is-on' : '')}
                aria-pressed={g === v}
                onClick={() => update({ grams: formatGrams(v) })}
              >
                {formatGrams(v)} g
              </button>
            ))}
          </div>
        </div>

        <div className="setup-cta">
          <button
            type="submit"
            className="btn btn-primary btn-xl"
            disabled={!valid}
            aria-describedby={valid ? undefined : 'setup-hint'}
          >
            <AppLogo /> Log first puff{' '}
            <span className="button-arrow" aria-hidden="true">
              ↗
            </span>
          </button>
          {!valid && (
            <p className="hint" id="setup-hint">
              {invalidGrams
                ? 'Enter a positive amount, like 0.5 or 0,5.'
                : !date
                  ? 'Choose a date.'
                  : !strain && g === null
                    ? 'Choose a strain and enter the amount.'
                    : !strain
                      ? 'Choose a strain.'
                      : 'Enter an amount in grams.'}
            </p>
          )}
        </div>
      </form>
    </div>
  )
}
