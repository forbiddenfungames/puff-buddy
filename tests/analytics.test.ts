import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createUsageAnalytics, type UsageEvent, type UsageScreen } from '../src/analytics'

function testBrowser() {
  const values = new Map<string, string>()
  const scripts: HTMLScriptElement[] = []
  const cookies = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
  }
  const browser = Object.assign(new EventTarget(), {
    location: new URL('https://example.test/secret?note=private#/history/secret'),
    localStorage: storage,
    document: {
      referrer: 'https://private.example/referrer',
      title: 'Private journal entry',
      get cookie() {
        return [...cookies].map(([key, value]) => `${key}=${value}`).join('; ')
      },
      set cookie(value: string) {
        const name = value.split('=')[0]
        if (/max-age=0/i.test(value)) cookies.delete(name)
      },
      createElement: () => ({}),
      head: { appendChild: (element: HTMLScriptElement) => scripts.push(element) },
    },
  })
  const commands = () => {
    const layer = (browser as unknown as { puffUsageLayer?: IArguments[] }).puffUsageLayer ?? []
    return layer.map(command => Array.from(command))
  }
  const events = () => commands().filter(([type]) => type === 'event')
  const create = (id = 'G-TEST123456') => createUsageAnalytics(id, browser as unknown as Window)
  const finishLoading = () => scripts.at(-1)?.onload?.call(scripts.at(-1)!, new Event('load'))
  const updateOtherTab = (choice: string | null) => {
    const key = [...values.keys()][0]
    if (choice === null) values.delete(key)
    else values.set(key, choice)
    browser.dispatchEvent(
      Object.assign(new Event('storage'), { key: choice === null ? null : key, storageArea: storage }),
    )
  }
  return { create, browser, scripts, storage, commands, events, cookies, finishLoading, updateOtherTab }
}

test('loads only upon opt-in, sends allowlisted events and deduplicates consecutive screen renders', () => {
  const page = testBrowser()
  const analytics = page.create()
  assert.equal(analytics.getUsageConsent(), 'undecided')
  analytics.trackScreen('setup')
  analytics.trackUsage('history_searched')
  analytics.setUsageConsent('declined')
  analytics.trackScreen('history')
  assert.equal(page.scripts.length, 0)
  assert.deepEqual(page.commands(), [])

  analytics.setUsageConsent('allowed')
  analytics.trackScreen('history')
  analytics.trackUsage('history_searched')
  analytics.trackScreen('detail')
  analytics.trackScreen('detail')
  analytics.trackScreen('history')
  analytics.trackScreen('raw-session-id' as UsageScreen)
  analytics.trackUsage('journal entry text' as UsageEvent)
  assert.equal(page.scripts.length, 1)
  assert.equal(page.scripts[0].referrerPolicy, 'no-referrer')
  page.finishLoading()

  const events = page.events()
  assert.deepEqual(
    events.map(([, event]) => event),
    ['page_view', 'history_searched', 'page_view', 'page_view'],
  )
  assert.deepEqual(
    events.map(([, , params]) => params.page_title),
    ['history', 'history', 'detail', 'history'],
  )
  assert.equal(events[0][2].page_location, 'https://example.test/history')
  assert.doesNotMatch(JSON.stringify(page.commands()), /secret|private|entry text|raw-session-id/i)
  const config = page.commands().find(([type]) => type === 'config')?.[2]
  assert.equal(config?.send_page_view, false)
  assert.equal(config?.allow_google_signals, false)
  assert.equal(config?.allow_ad_personalization_signals, false)
})

test('drops queued events on revocation, honours storage changes and expires only its own cookies', () => {
  const page = testBrowser()
  const analytics = page.create()
  const choices: string[] = []
  const unsubscribe = analytics.subscribeUsageConsent(() => choices.push(analytics.getUsageConsent()))
  analytics.setUsageConsent('allowed')
  analytics.trackScreen('settings')
  analytics.trackUsage('journal_finished')
  page.updateOtherTab('declined')
  page.finishLoading()
  assert.deepEqual(page.events(), [])
  analytics.trackUsage('journal_resumed')
  page.updateOtherTab('allowed')
  analytics.trackUsage('journal_started')
  const config = page.commands().find(([type]) => type === 'config')?.[2]
  assert.ok(config?.cookie_prefix)
  page.cookies.set(config.cookie_prefix + '_ga', 'id')
  page.cookies.set(config.cookie_prefix + '_ga_TEST123456', 'session')
  page.cookies.set('unrelated', 'keep')
  page.updateOtherTab(null)
  assert.equal(page.browser['ga-disable-G-TEST123456' as keyof typeof page.browser], true)
  analytics.trackUsage('journal_resumed')
  unsubscribe()
  analytics.setUsageConsent('declined')
  assert.deepEqual(choices, ['allowed', 'declined', 'allowed', 'undecided'])
  assert.deepEqual([...page.cookies.keys()], ['unrelated'])
  assert.deepEqual(
    page.events().map(([, event]) => event),
    ['page_view', 'journal_started'],
  )
})

test('invalid configuration and blocked storage or script leave journal actions usable', () => {
  const missing = testBrowser()
  for (const id of ['', 'G-/some-path', 'AW-1234']) {
    const analytics = missing.create(id)
    assert.equal(analytics.analyticsAvailable(), false)
    analytics.setUsageConsent('allowed')
    analytics.trackScreen('live')
  }
  assert.equal(missing.scripts.length, 0)

  const blocked = testBrowser()
  blocked.storage.getItem = () => {
    throw new Error('Storage access denied')
  }
  blocked.storage.setItem = () => {
    throw new Error('Storage access denied')
  }
  const analytics = blocked.create()
  analytics.setUsageConsent('allowed')
  analytics.trackScreen('live')
  assert.equal(blocked.scripts.length, 0)

  const rejected = testBrowser()
  const enabled = rejected.create()
  enabled.setUsageConsent('allowed')
  enabled.trackScreen('live')
  rejected.scripts[0].onerror?.call(rejected.scripts[0], new Event('error'))
  enabled.trackUsage('journal_started')
  assert.equal(rejected.scripts.length, 1)
  assert.deepEqual(rejected.events(), [])
})

test('automatically collected GA engagement uses the latest safe screen after navigation', () => {
  const page = testBrowser()
  const analytics = page.create()
  analytics.setUsageConsent('allowed')
  analytics.trackScreen('setup')
  analytics.trackScreen('settings')
  page.finishLoading()

  // Destinations override global fields when GA generates its own events.
  let globalFields: Record<string, unknown> = {}
  let destination: Record<string, unknown> = {}
  let atConfiguration: Record<string, unknown> = {}
  for (const [command, value, options] of page.commands()) {
    if (command === 'set') globalFields = { ...globalFields, ...value }
    if (command === 'config') {
      destination = options
      atConfiguration = { ...globalFields, ...destination }
    }
  }
  assert.equal(atConfiguration.page_location, 'https://example.test/setup')
  const engagement = { ...globalFields, ...destination }
  assert.equal(engagement.page_location, 'https://example.test/settings')
  assert.equal(engagement.page_title, 'settings')
  assert.equal(engagement.page_referrer, '')
})
