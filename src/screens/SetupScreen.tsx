import { useMemo, useState } from 'react'
import { AppLogo } from '../components/AppLogo'
import { StrainPicker } from '../components/StrainPicker'
import { formatGrams, parseGrams } from '../grams'
import { loadSetupDraft, saveSetupDraft, type SetupDraft } from '../setupDraft'
import { todayISO } from '../time'
import type { Session, SessionStrain } from '../types'
import type { StartInput } from '../useStore'

const PRESETS = [0.25, 0.5, 1, 1.5, 2]

export function SetupScreen({ onStart, sessions, userId, rememberDraft = true }: {
  onStart: (input: StartInput) => void
  sessions: readonly Session[]
  userId?: string
  rememberDraft?: boolean
}) {
  const [date, setDate] = useState(todayISO)
  const [draft, setDraft] = useState<SetupDraft>(() => rememberDraft ? loadSetupDraft(userId) : { grams: '', strain: null, query: null })
  const update = (edits: Partial<SetupDraft>) => {
    setDraft(previous => ({ ...previous, ...edits }))
    if (rememberDraft) saveSetupDraft(edits, userId)
  }
  const { grams, strain: lastStrain, query } = draft
  const strain = query === null ? lastStrain : null
  const setStrain = (strain: SessionStrain) => update({ strain, query: null })
  const suggestions = useMemo(() => lastStrain?.custom
    ? [{ strain: lastStrain }, ...sessions] : sessions, [lastStrain, sessions])
  const g = parseGrams(grams)
  const presets = g !== null && !PRESETS.includes(g) ? [...PRESETS, g].sort((a, b) => a - b) : PRESETS
  const valid = !!strain && !!date && g !== null
  const invalidGrams = grams !== '' && g === null

  return (
    <div className="setup-layout">
      <section className="setup-intro" aria-labelledby="welcome-title">
        <span className="eyebrow"><span className="tiny-spark" aria-hidden="true">✳</span> Your personal puff journal</span>
        <h1 className="hero-title" id="welcome-title">A little bud.<br />A little <span>clarity.</span></h1>
        <p className="hero-copy">Get to know your green. Keep track of your strains, puffs, and how you feel along the way.</p>
        <div className="mascot-scene">
          <img src="./mascot.webp" alt="" width={230} height={230} draggable={false} />
          <span className="mascot-sticker">stay curious, bud <span aria-hidden="true">✳</span></span>
        </div>
        <div className="intro-caption"><span aria-hidden="true">✦</span> A little more mindful, one puff at a time.</div>
      </section>

      <form
        className="setup"
        onSubmit={e => {
          e.preventDefault()
          if (valid && strain) onStart({ date, strain, grams: g })
        }}
      >
        <div className="setup-heading">
          <div><span className="eyebrow">New session</span><h2 className="h-display">Set the scene.</h2></div>
          <AppLogo size={48} />
        </div>
        <p className="lede">The details now. The feels as you go.</p>

        <label className="field">
          <span className="field-label">Date</span>
          <input className="input input-mono" type="date" value={date} onChange={e => setDate(e.target.value)} required />
        </label>

        <div className="field">
          <span className="field-label" id="strain-label">Strain</span>
          <StrainPicker value={strain} onChange={setStrain} sessions={suggestions}
            query={query ?? ''} onQueryChange={query => update({ query })} />
          {!strain && lastStrain && (
            <button type="button" className="link field-link" onClick={() => setStrain(lastStrain)}>
              Use {lastStrain.name} again
            </button>
          )}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="session-grams">Total grams</label>
          <div className="grams">
            <input
              id="session-grams" className="input input-mono" type="text" inputMode="decimal"
              placeholder="0.5" value={grams} onChange={e => update({ grams: e.target.value })} required
              aria-invalid={invalidGrams} aria-describedby={invalidGrams ? 'setup-hint' : undefined}
            />
            <span className="grams-unit">g</span>
          </div>
          <div className="grams-presets" role="group" aria-label="Common amounts">
            {presets.map(v => (
              <button key={v} type="button" className={'preset' + (g === v ? ' is-on' : '')} aria-pressed={g === v} onClick={() => update({ grams: formatGrams(v) })}>
                {formatGrams(v)} g
              </button>
            ))}
          </div>
        </div>

        <div className="setup-cta">
          <button type="submit" className="btn btn-primary btn-xl" disabled={!valid} aria-describedby="setup-hint">
            <AppLogo /> I got a puff <span className="button-arrow" aria-hidden="true">↗</span>
          </button>
          <p className="hint" id="setup-hint">
            {invalidGrams ? 'Enter a positive amount, like 0.5 or 0,5.'
              : valid ? 'All set. Start when you’re ready.' : 'Pick your strain and amount to get started.'}
          </p>
        </div>
      </form>
    </div>
  )
}
