import { useState, useSyncExternalStore } from 'react'
import { analyticsAvailable, getUsageConsent, setUsageConsent, subscribeUsageConsent } from '../analytics'

const description = 'With your permission, Google Analytics uses a browser identifier to count visits and show which screens and features people use. Puff Tracker excludes journal contents and account details from analytics.'

function useUsagePreference() {
  const consent = useSyncExternalStore(subscribeUsageConsent, getUsageConsent, getUsageConsent)
  const [saveFailed, setSaveFailed] = useState(false)
  function choose(allow: boolean) {
    setUsageConsent(allow ? 'allowed' : 'declined')
    setSaveFailed(allow && getUsageConsent() !== 'allowed')
  }
  const feedback = saveFailed && consent !== 'allowed' && (
    <p className="sync-error" role="alert">This browser couldn’t save your choice. Usage analytics is still off.</p>
  )
  return { consent, choose, feedback }
}

export function UsageConsentPrompt() {
  const { consent, choose, feedback } = useUsagePreference()
  if (!analyticsAvailable() || consent !== 'undecided') return null

  return (
    <aside className="sync-panel" aria-labelledby="usage-prompt-title">
      <h2 className="block-title" id="usage-prompt-title">Share usage analytics?</h2>
      <p className="data-copy">
        {description} You can change your choice in Settings.{' '}
        <a className="policy-link" href="./privacy.html" target="_blank" rel="noopener noreferrer">Privacy Policy</a>
      </p>
      <div className="data-actions">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => choose(true)}>Allow analytics</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => choose(false)}>Decline</button>
      </div>
      {feedback}
    </aside>
  )
}

export function UsageAnalyticsSetting() {
  const { consent, choose, feedback } = useUsagePreference()
  if (!analyticsAvailable()) return null

  return (
    <section className="block data" aria-labelledby="usage-setting-title">
      <h2 className="block-title" id="usage-setting-title">Usage analytics</h2>
      <p className="data-copy" id="usage-setting-description">{description}</p>
      <label className="trust-choice">
        <input type="checkbox" checked={consent === 'allowed'} aria-describedby="usage-setting-description"
          onChange={event => choose(event.target.checked)} />
        Share usage analytics from this browser
      </label>
      {feedback}
    </section>
  )
}
