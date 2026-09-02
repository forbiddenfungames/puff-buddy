import { useState } from 'react'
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
    <form
      className="setup"
      onSubmit={e => {
        e.preventDefault()
        if (valid && strain) onStart({ date, strain, grams: g })
      }}
    >
      <h1 className="h-display">New session</h1>
      <p className="lede">Set the scene, then log it puff by puff.</p>

      <label className="field">
        <span className="field-label">Date</span>
        <input className="input input-mono" type="date" value={date} onChange={e => setDate(e.target.value)} required />
      </label>

      <div className="field">
        <span className="field-label" id="strain-label">
          Strain
        </span>
        <StrainPicker value={strain} onChange={setStrain} />
        {!strain && lastStrain && (
          <button type="button" className="link field-link" onClick={() => setStrain(lastStrain)}>
            Same as last time: {lastStrain.name}
          </button>
        )}
      </div>

      <label className="field">
        <span className="field-label">Total grams</span>
        <div className="grams">
          <input
            className="input input-mono"
            type="number"
            inputMode="decimal"
            step="0.05"
            min="0.05"
            placeholder="0.5"
            value={grams}
            onChange={e => setGrams(e.target.value)}
          />
          <span className="grams-unit">g</span>
        </div>
        <div className="grams-presets" aria-label="Common amounts">
          {PRESETS.map(v => (
            <button
              key={v}
              type="button"
              className={'preset' + (g === v ? ' is-on' : '')}
              onClick={() => setGrams(String(v))}
            >
              {v} g
            </button>
          ))}
        </div>
      </label>

      <div className="setup-cta">
        {valid ? (
          <button type="submit" className="btn btn-primary btn-xl appear">
            I got a puff
          </button>
        ) : (
          <p className="hint">Pick a strain and an amount, and the puff button appears.</p>
        )}
      </div>
    </form>
  )
}
