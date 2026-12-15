import { aggregateCounts, gaConsentKey, journalActions } from './aggregateCounts'

const screens = ['setup', 'live', 'history', 'statistics', 'detail', 'settings'] as const
export type UsageScreen = (typeof screens)[number]
export type UsageEvent = (typeof journalActions)[number]
export type UsageConsent = 'undecided' | 'allowed' | 'declined'

const cookiePrefix = 'puffbuddy'
const adConsent = { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' }
type Hit = { event: UsageEvent | 'page_view'; screen?: UsageScreen }
type TagWindow = Window & { puffUsageLayer?: IArguments[]; [key: `ga-disable-${string}`]: boolean }

export function createUsageAnalytics(
  measurementId: string,
  browser?: Window,
  counters?: Pick<typeof aggregateCounts, 'count' | 'preserveAggregatePreference'>,
) {
  const target = browser as TagWindow | undefined
  const configured = !!target && /^G-[A-Z0-9]+$/.test(measurementId)
  const disableKey = `ga-disable-${measurementId}` as const
  const listeners = new Set<() => void>()
  let deniedInTab = false

  function readConsent(): UsageConsent {
    if (!configured) return 'undecided'
    if (deniedInTab) return 'declined'
    try {
      const value = target?.localStorage.getItem(gaConsentKey)
      return value === 'allowed' || value === 'declined' ? value : 'undecided'
    } catch {
      return 'undecided'
    }
  }

  let consent = readConsent()
  let currentScreen: UsageScreen | undefined
  let scriptStatus: 'idle' | 'loading' | 'ready' | 'blocked' = 'idle'
  let tagConfigured = false
  let pending: Hit[] = []

  function gtag(..._args: unknown[]) {
    // eslint-disable-next-line prefer-rest-params -- gtag.js only recognizes the arguments object used by Google's tag snippet.
    target?.puffUsageLayer?.push(arguments)
  }

  function pageFields(screen?: UsageScreen) {
    return {
      page_title: screen ?? 'Puff Buddy',
      page_location: target!.location.origin + '/' + (screen ?? ''),
      page_referrer: '',
    }
  }

  function configureTag(firstScreen?: UsageScreen) {
    if (tagConfigured) return
    const defaults = {
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      cookie_domain: 'none',
      cookie_path: '/',
      cookie_prefix: cookiePrefix,
    }
    gtag('consent', 'default', { ...adConsent, analytics_storage: 'granted' })
    gtag('js', new Date())
    // Keep page fields at global scope so later navigation also updates automatic engagement events.
    gtag('set', pageFields(firstScreen))
    gtag('config', measurementId, defaults)
    tagConfigured = true
  }

  function deliver(hit: Hit) {
    const fields = pageFields(hit.screen)
    if (hit.event === 'page_view') gtag('set', fields)
    gtag('event', hit.event, { send_to: measurementId, ...fields })
  }

  function send(hit: Hit) {
    if (!target || consent !== 'allowed' || readConsent() !== 'allowed' || scriptStatus === 'blocked') return
    if (scriptStatus === 'ready') {
      configureTag(hit.screen)
      deliver(hit)
      return
    }
    // A slow or blocked tag must never delay the journal or grow memory without bound.
    if (pending.length < 50) pending.push(hit)
    if (scriptStatus === 'loading') return
    scriptStatus = 'loading'
    try {
      target.puffUsageLayer ??= []
      const script = target.document.createElement('script')
      script.async = true
      script.referrerPolicy = 'no-referrer'
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + measurementId + '&l=puffUsageLayer'
      script.onload = () => {
        scriptStatus = 'ready'
        const buffered = pending
        pending = []
        if (consent !== 'allowed' || readConsent() !== 'allowed') return
        configureTag(buffered[0]?.screen)
        buffered.forEach(deliver)
      }
      script.onerror = () => {
        scriptStatus = 'blocked'
        pending = []
      }
      target.document.head.appendChild(script)
    } catch {
      scriptStatus = 'blocked'
      pending = []
    }
  }

  function clearCookies() {
    try {
      for (const cookie of target!.document.cookie.split(';')) {
        const name = cookie.trim().split('=')[0]
        if (name === cookiePrefix + '_ga' || name.startsWith(cookiePrefix + '_ga_')) {
          target!.document.cookie = name + '=; Path=/; Max-Age=0'
        }
      }
    } catch {
      /* Cookie access can be blocked independently of local storage. */
    }
  }

  function applyConsent(next: UsageConsent) {
    if (!target || consent === next) return
    consent = next
    target[disableKey] = next !== 'allowed'
    if (next === 'allowed') {
      if (tagConfigured) gtag('consent', 'update', { ...adConsent, analytics_storage: 'granted' })
      if (currentScreen) send({ event: 'page_view', screen: currentScreen })
    } else {
      pending = []
      if (tagConfigured) gtag('consent', 'update', { ...adConsent, analytics_storage: 'denied' })
      clearCookies()
    }
    listeners.forEach(callback => callback())
  }

  if (configured && target) {
    target[disableKey] = consent !== 'allowed'
    target.addEventListener('storage', event => {
      if (event.key === gaConsentKey || event.key === null) applyConsent(readConsent())
    })
  }

  return {
    analyticsAvailable: () => configured,
    getUsageConsent: () => consent,
    subscribeUsageConsent(callback: () => void) {
      listeners.add(callback)
      return () => {
        listeners.delete(callback)
      }
    },
    setUsageConsent(value: Exclude<UsageConsent, 'undecided'>) {
      if (!configured || !target || (value !== 'allowed' && value !== 'declined')) return
      // Capture the counter default or a legacy opt-out before changing the old shared preference.
      counters?.preserveAggregatePreference()
      try {
        target.localStorage.setItem(gaConsentKey, value)
        deniedInTab = false
      } catch {
        if (value === 'declined') {
          deniedInTab = true
          try {
            target.localStorage.removeItem(gaConsentKey)
          } catch {
            /* Keep the tab opted out. */
          }
        }
      }
      applyConsent(readConsent())
    },
    trackScreen(screen: UsageScreen) {
      if (!screens.includes(screen) || screen === currentScreen) return
      currentScreen = screen
      if (screen === 'statistics') counters?.count('statistics_opened')
      send({ event: 'page_view', screen })
    },
    trackUsage(event: UsageEvent) {
      if (!journalActions.includes(event)) return
      counters?.count(event)
      send({ event, screen: currentScreen })
    },
  }
}

const env = import.meta.env
const measurementId = env?.VITE_FIREBASE_DISABLED === 'true' ? '' : (env?.VITE_FIREBASE_MEASUREMENT_ID?.trim() ?? '')
export const { analyticsAvailable, getUsageConsent, setUsageConsent, subscribeUsageConsent, trackUsage, trackScreen } =
  createUsageAnalytics(measurementId, typeof window === 'undefined' ? undefined : window, aggregateCounts)
