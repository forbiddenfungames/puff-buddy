import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createAggregateCounts, type AggregateEvent } from '../src/aggregateCounts'
import { createUsageAnalytics } from '../src/analytics'

const endpoint = 'https://counts.forbiddenfungames.com/count'
const consentKey = 'puff-buddy.usage-consent.v1'

function fixture(existingChoice?: string) {
  const values = new Map<string, string>()
  if (existingChoice) values.set(consentKey, existingChoice)
  const calls: { url: string; options: RequestInit }[] = []
  const scripts: HTMLScriptElement[] = []
  const browser = Object.assign(new EventTarget(), {
    location: new URL('https://puff.forbiddenfungames.com/secret/?private=1#/history/example'),
    navigator: { globalPrivacyControl: false },
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value) },
      removeItem: (key: string) => { values.delete(key) },
    },
    document: {
      cookie: '', createElement: () => ({}),
      head: { appendChild: (element: HTMLScriptElement) => scripts.push(element) },
    },
    fetch: async (url: string, options: RequestInit) => { calls.push({ url, options }); return new Response(null, { status: 204 }) },
  })
  const target = browser as unknown as Window
  const counts = createAggregateCounts(endpoint, target)
  const analytics = createUsageAnalytics('G-TEST123456', target, counts)
  return { values, browser, target, calls, scripts, counts, analytics }
}

test('one action contributes once to the total whether GA4 is off or on; renders and granting consent never replay counters', () => {
  const f = fixture()
  f.analytics.trackUsage('journal_started')
  f.analytics.trackScreen('statistics')
  f.analytics.trackScreen('statistics')
  assert.equal(f.scripts.length, 0)
  f.analytics.setUsageConsent('allowed')
  f.scripts[0].onload?.call(f.scripts[0], new Event('load'))
  f.analytics.trackScreen('statistics')
  f.analytics.trackScreen('history')
  f.analytics.trackScreen('statistics')
  f.analytics.trackUsage('journal_finished')
  f.counts.count('private raw query' as AggregateEvent)
  assert.deepEqual(f.calls.map(x => x.options.body), ['journal_started', 'statistics_opened', 'statistics_opened', 'journal_finished'])
  assert.ok(f.calls.every(({ url, options }) => url === endpoint && options.method === 'POST' && options.credentials === 'omit' && options.referrerPolicy === 'no-referrer' && options.redirect === 'error'))
  const layer = (f.target as unknown as { puffUsageLayer: IArguments[] }).puffUsageLayer
  assert.equal(layer.filter(x => x[0] === 'event' && x[1] === 'journal_finished').length, 1)
})

test('revoking Google Analytics in Settings preserves default counts across reload; first-use Decline disables both', () => {
  const settings = fixture()
  settings.analytics.setUsageConsent('allowed')
  settings.analytics.setUsageConsent('declined')
  assert.equal(settings.analytics.getUsageConsent(), 'declined')
  assert.equal(settings.counts.getAggregateEnabled(), true)
  assert.equal(createAggregateCounts(endpoint, settings.target).getAggregateEnabled(), true)

  const prompt = fixture()
  prompt.counts.setAggregateEnabled(false)
  prompt.analytics.setUsageConsent('declined')
  assert.equal(prompt.analytics.getUsageConsent(), 'declined')
  assert.equal(createAggregateCounts(endpoint, prompt.target).getAggregateEnabled(), false)
})

test('previous declines survive enabling GA4 and fresh page loads until aggregate counts are explicitly enabled', () => {
  const f = fixture('declined')
  assert.equal(f.counts.getAggregateEnabled(), false)
  f.analytics.setUsageConsent('allowed')
  const reopened = createAggregateCounts(endpoint, f.target)
  reopened.count('journal_resumed')
  assert.deepEqual(f.calls, [])
  reopened.setAggregateEnabled(true)
  f.analytics.setUsageConsent('declined') // Settings GA controls preserve an explicit aggregate choice.
  reopened.count('journal_resumed')
  reopened.setAggregateEnabled(false)
  f.analytics.setUsageConsent('allowed')
  reopened.count('journal_resumed')
  assert.deepEqual(f.calls.map(x => x.options.body), ['journal_resumed'])
})

test('counter settings update in this tab and other tabs; a request checks the current choice even before storage events arrive', () => {
  const f = fixture()
  const changes: boolean[] = []
  const unsubscribe = f.counts.subscribeAggregate(() => changes.push(f.counts.getAggregateEnabled()))
  f.counts.setAggregateEnabled(false)
  f.counts.setAggregateEnabled(true)
  const key = [...f.values.keys()].find(key => key !== consentKey)!
  f.values.set(key, 'disabled')
  f.counts.count('history_searched')
  f.browser.dispatchEvent(Object.assign(new Event('storage'), { key, storageArea: f.browser.localStorage }))
  unsubscribe()
  assert.deepEqual(changes, [false, true, false])
  assert.deepEqual(f.calls, [])
})

test('invalid destinations, blocked preferences and Global Privacy Control disable sending', () => {
  const f = fixture()
  for (const url of ['', 'https://evil.example/count', endpoint + '?id=1', 'http://localhost:3000/count']) {
    assert.equal(createAggregateCounts(url, f.target).aggregateAvailable(), false)
  }
  assert.equal(createAggregateCounts('http://127.0.0.1:1234/count', f.target, true).aggregateAvailable(), true)
  f.browser.navigator.globalPrivacyControl = true
  f.counts.setAggregateEnabled(true)
  f.counts.count('journal_started')
  assert.equal(f.counts.getAggregateEnabled(), false)
  f.browser.navigator.globalPrivacyControl = false
  f.browser.localStorage.setItem = () => { throw Error('preferences blocked') }
  const blocked = createAggregateCounts(endpoint, f.target)
  blocked.count('journal_started')
  assert.equal(blocked.getAggregateEnabled(), false)
  assert.deepEqual(f.calls, [])
})

test('an unavailable collector is best effort and never retries or interrupts the journal', async () => {
  const f = fixture()
  let attempts = 0
  f.browser.fetch = async () => { attempts++; throw Error('offline') }
  f.counts.count('history_searched')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(attempts, 1)
  f.browser.fetch = () => { throw Error('blocked') }
  assert.doesNotThrow(() => f.counts.count('journal_started'))
})

test('a failed opt-out immediately stops this tab and reports whether the choice persisted', () => {
  const f = fixture()
  assert.equal(f.counts.setAggregateEnabled(true), true)
  f.browser.localStorage.setItem = () => { throw Error('storage is now full') }
  assert.equal(f.counts.setAggregateEnabled(false), false)
  assert.equal(f.counts.getAggregateEnabled(), false)
  f.counts.count('journal_started')
  assert.deepEqual(f.calls, [])
})
