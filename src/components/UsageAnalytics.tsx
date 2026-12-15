import { useState, useSyncExternalStore } from 'react'
import {
  aggregateAvailable,
  aggregateBlockedByPrivacySignal,
  getAggregateEnabled,
  setAggregateEnabled,
  subscribeAggregate,
} from '../aggregateCounts'
import { analyticsAvailable, getUsageConsent, setUsageConsent, subscribeUsageConsent } from '../analytics'

const googleDescription =
  'With your permission, Google Analytics uses a browser identifier to show how people move between screens and which features they use. Journal contents and account details stay out of these reports.'
const countsDescription =
  'Forbidden Fun Games counts app opens, journal starts, finishes and resumes, History searches, and Statistics views. Each action adds one to a daily total. We send the action name without a visitor ID or journal contents.'
const noticeKey = 'puff-buddy.aggregate-notice.v1'

function useUsagePreference() {
  const consent = useSyncExternalStore(subscribeUsageConsent, getUsageConsent, getUsageConsent)
  const [saveFailed, setSaveFailed] = useState(false)
  function choose(allow: boolean) {
    setUsageConsent(allow ? 'allowed' : 'declined')
    setSaveFailed(allow && getUsageConsent() !== 'allowed')
  }
  const feedback = saveFailed && consent !== 'allowed' && (
    <p className="sync-error" role="alert">
      This browser couldn’t save your choice. Google Analytics is still off.
    </p>
  )
  return { consent, choose, feedback }
}

export function UsageConsentPrompt() {
  const { consent, choose, feedback } = useUsagePreference()
  const countsEnabled = useSyncExternalStore(subscribeAggregate, getAggregateEnabled, getAggregateEnabled)
  const [noticeSeen, setNoticeSeen] = useState(() => {
    try {
      return window.localStorage.getItem(noticeKey) === 'seen'
    } catch {
      return false
    }
  })
  const askGoogle = analyticsAvailable() && consent === 'undecided'
  if (!askGoogle && (!countsEnabled || noticeSeen)) return null

  function dismissCountsNotice() {
    setNoticeSeen(true)
    try {
      window.localStorage.setItem(noticeKey, 'seen')
    } catch {
      /* The notice stays dismissed until reload. */
    }
  }

  return (
    <aside className="sync-panel" aria-labelledby="usage-prompt-title">
      <h2 className="block-title" id="usage-prompt-title">
        {askGoogle ? 'Allow Google Analytics?' : 'Daily feature counts'}
      </h2>
      {countsEnabled && (
        <p className="data-copy">
          <strong>Aggregate counts are on.</strong> {countsDescription} You can turn counts off in Settings.
        </p>
      )}
      {askGoogle && (
        <p className="data-copy">
          {googleDescription}
          {countsEnabled && ' Decline turns both types of reporting off.'}
        </p>
      )}
      <a className="policy-link" href="./privacy.html#analytics" target="_blank" rel="noopener noreferrer">
        Usage analytics privacy details
      </a>
      <div className="data-actions">
        {askGoogle ? (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                choose(true)
                if (countsEnabled) dismissCountsNotice()
              }}
            >
              Allow analytics
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                if (aggregateAvailable()) setAggregateEnabled(false)
                choose(false)
              }}
            >
              Decline
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn-ghost btn-sm" onClick={dismissCountsNotice}>
              Got it
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAggregateEnabled(false)}>
              Turn off aggregate counts
            </button>
          </>
        )}
      </div>
      {feedback}
    </aside>
  )
}

export function UsageAnalyticsSetting() {
  const { consent, choose, feedback } = useUsagePreference()
  const countsEnabled = useSyncExternalStore(subscribeAggregate, getAggregateEnabled, getAggregateEnabled)
  const [countSaveFailed, setCountSaveFailed] = useState(false)
  const showCounts = aggregateAvailable()
  const showGoogle = analyticsAvailable()
  if (!showCounts && !showGoogle) return null

  return (
    <section className="block data" aria-labelledby="usage-setting-title">
      <h2 className="block-title" id="usage-setting-title">
        Usage analytics
      </h2>
      {showCounts && (
        <div>
          <label className="trust-choice">
            <input
              type="checkbox"
              checked={countsEnabled}
              disabled={aggregateBlockedByPrivacySignal()}
              aria-describedby="aggregate-setting-description"
              onChange={event => {
                const enabled = event.target.checked
                setCountSaveFailed(!setAggregateEnabled(enabled) || enabled !== getAggregateEnabled())
              }}
            />
            Share aggregate counts
          </label>
          <p className="data-copy" id="aggregate-setting-description">
            {countsDescription}{' '}
            {aggregateBlockedByPrivacySignal()
              ? 'Global Privacy Control keeps aggregate counts off in this browser.'
              : 'This preference applies to this browser.'}
          </p>
          {countSaveFailed && (
            <p className="sync-error" role="alert">
              This browser couldn’t save your choice for future visits. Aggregate counts are{' '}
              {countsEnabled ? 'on' : 'off'} for this tab.
            </p>
          )}
        </div>
      )}
      {showGoogle && (
        <div>
          <label className="trust-choice">
            <input
              type="checkbox"
              checked={consent === 'allowed'}
              aria-describedby="usage-setting-description"
              onChange={event => choose(event.target.checked)}
            />
            Share usage with Google Analytics
          </label>
          <p className="data-copy" id="usage-setting-description">
            {googleDescription}
          </p>
          {feedback}
        </div>
      )}
    </section>
  )
}
