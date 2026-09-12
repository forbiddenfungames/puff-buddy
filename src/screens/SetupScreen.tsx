import { useState } from 'react'
import { BudMascot, LeafMark } from '../components/Botanical'
import { StrainPicker } from '../components/StrainPicker'
import { todayISO } from '../time'
import type { SessionStrain } from '../types'
import type { StartInput } from '../useStore'

const PRESETS = [0.25, 0.5, 1, 1.5, 2, 3.5]

export function SetupScreen({ onStart, lastStrain }: { onStart: (input: StartInput) => void; lastStrain?: SessionStrain }) {
  const [date, setDate] = useState(todayISO)
  const [strain, setStrain] = useState<SessionStrain | null>(null)
  const [grams, setGrams] = useState('')
  const g = parseFloat(grams)
  const valid = !!strain && !!date && Number.isFinite(g) && g > 0

  return (
    <div className="setup-layout">
      <section className="setup-intro" aria-labelledby="welcome-title">
        <span className="eyebrow"><span className="tiny-spark" aria-hidden="true">✳</span> Your personal puff journal</span>
        <h1 className="hero-title" id="welcome-title">A little bud.<br />A little <span>clarity.</span></h1>
        <p className="hero-copy">Get to know your green. Keep track of your strains, puffs, and how you feel along the way.</p>
        <div className="mascot-scene">
          <BudMascot />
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
          <span className="form-stamp"><LeafMark /></span>
        </div>
        <p className="lede">The details now. The feels as you go.</p>

        <label className="field">
          <span className="field-label"><span className="field-number" aria-hidden="true">01</span> Date</span>
          <input className="input input-mono" type="date" value={date} onChange={e => setDate(e.target.value)} required />
        </label>

        <div className="field">
          <span className="field-label" id="strain-label"><span className="field-number" aria-hidden="true">02</span> Strain</span>
          <StrainPicker value={strain} onChange={setStrain} />
          {!strain && lastStrain && (
            <button type="button" className="link field-link" onClick={() => setStrain(lastStrain)}>
              Same as last time: {lastStrain.name}
            </button>
          )}
        </div>

        <div className="field">
          <label className="field-label" htmlFor="session-grams"><span className="field-number" aria-hidden="true">03</span> Total grams</label>
          <div className="grams">
            <input id="session-grams" className="input input-mono" type="number" inputMode="decimal" step="0.05" min="0.05" placeholder="0.5" value={grams} onChange={e => setGrams(e.target.value)} required />
            <span className="grams-unit">g</span>
          </div>
          <div className="grams-presets" role="group" aria-label="Common amounts">
            {PRESETS.map(v => (
              <button key={v} type="button" className={'preset' + (g === v ? ' is-on' : '')} aria-pressed={g === v} onClick={() => setGrams(String(v))}>
                {v} g
              </button>
            ))}
          </div>
        </div>

        <div className="setup-cta">
          <button type="submit" className="btn btn-primary btn-xl" disabled={!valid} aria-describedby="setup-hint">
            <LeafMark /> I got a puff <span className="button-arrow" aria-hidden="true">↗</span>
          </button>
          <p className="hint" id="setup-hint">{valid ? 'All set. Start when you’re ready.' : 'Pick your strain and amount to get started.'}</p>
        </div>
      </form>
    </div>
  )
}
