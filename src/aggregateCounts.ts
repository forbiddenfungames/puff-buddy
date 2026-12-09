export const journalActions = ['journal_started', 'journal_finished', 'journal_resumed', 'history_searched'] as const
const counterEvents = [...journalActions, 'statistics_opened'] as const
export type AggregateEvent = typeof counterEvents[number]
export const gaConsentKey = 'puff-buddy.usage-consent.v1'
const preferenceKey = 'puff-buddy.aggregate-counts.v1'
const productionEndpoint = 'https://counts.forbiddenfungames.com/count'

function validEndpoint(endpoint: string, development: boolean) {
  if (endpoint === productionEndpoint) return true
  return development && /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\/count$/.test(endpoint)
}

export function createAggregateCounts(endpoint: string, target?: Window, development = false) {
  const configured = !!target && validEndpoint(endpoint, development)
  const listeners = new Set<() => void>()
  let storageAvailable = false
  let disabledInTab = false

  function aggregateBlockedByPrivacySignal() {
    const navigator = target?.navigator as (Navigator & { globalPrivacyControl?: boolean }) | undefined
    return navigator?.globalPrivacyControl === true
  }

  function getAggregateEnabled() {
    if (!configured || !target || !storageAvailable || disabledInTab || aggregateBlockedByPrivacySignal()) return false
    try {
      const choice = target.localStorage.getItem(preferenceKey)
      if (choice !== null) return choice === 'enabled'
      return target.localStorage.getItem(gaConsentKey) !== 'declined'
    } catch { return false }
  }

  function rememberAggregatePreference() {
    if (!configured || !target) return
    try {
      const storage = target.localStorage
      if (storage.getItem(preferenceKey) !== null) return
      const previouslyDeclined = storage.getItem(gaConsentKey) === 'declined'
      storage.setItem(preferenceKey, previouslyDeclined ? 'disabled' : 'enabled')
    } catch { disabledInTab = true }
  }

  if (configured && target) {
    try {
      const storage = target.localStorage
      // Default-on reporting requires a working opt-out. The probe contains no identifier and is removed immediately.
      const probe = preferenceKey + '.probe'
      storage.setItem(probe, '1')
      storageAvailable = storage.getItem(probe) === '1'
      storage.removeItem(probe)
      if (storage.getItem(gaConsentKey) === 'declined') rememberAggregatePreference()
    } catch { storageAvailable = false }
  }
  let lastEnabled = getAggregateEnabled()
  function notify() {
    const enabled = getAggregateEnabled()
    if (enabled === lastEnabled) return
    lastEnabled = enabled
    listeners.forEach(callback => callback())
  }

  if (configured && target) {
    target.addEventListener('storage', event => {
      if (event.key === gaConsentKey && event.newValue === 'declined') rememberAggregatePreference()
      if (event.key === preferenceKey || event.key === gaConsentKey || event.key === null) notify()
    })
  }

  return {
    aggregateAvailable: () => configured,
    aggregateBlockedByPrivacySignal,
    getAggregateEnabled,
    subscribeAggregate(callback: () => void) {
      listeners.add(callback)
      return () => { listeners.delete(callback) }
    },
    setAggregateEnabled(enabled: boolean) {
      if (!configured || !target || (enabled && aggregateBlockedByPrivacySignal())) return false
      const choice = enabled ? 'enabled' : 'disabled'
      try {
        target.localStorage.setItem(preferenceKey, choice)
        storageAvailable = target.localStorage.getItem(preferenceKey) === choice
        disabledInTab = !storageAvailable
      } catch { disabledInTab = true }
      notify()
      return !disabledInTab
    },
    preserveAggregatePreference() {
      rememberAggregatePreference()
      notify()
    },
    count(event: AggregateEvent) {
      if (!target || !counterEvents.includes(event) || !getAggregateEnabled()) return
      try {
        void target.fetch(endpoint, {
          method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: event,
          credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', keepalive: true,
        }).catch(() => { /* An uncertain delivery must not be retried and counted twice. */ })
      } catch { /* The journal works when a browser blocks fetch. */ }
    },
  }
}

const env = import.meta.env
const endpoint = env?.VITE_FIREBASE_DISABLED === 'true' ? '' : env?.VITE_AGGREGATE_COUNTS_URL?.trim() ?? ''
export const aggregateCounts = createAggregateCounts(endpoint, typeof window === 'undefined' ? undefined : window, env?.DEV)
export const { aggregateAvailable, aggregateBlockedByPrivacySignal, getAggregateEnabled, setAggregateEnabled, subscribeAggregate } = aggregateCounts
