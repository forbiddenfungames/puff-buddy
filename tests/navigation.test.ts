import assert from 'node:assert/strict'
import { test } from 'node:test'
import { backTo, navigate, parseView, readView, viewPath, type View } from '../src/navigation'

// Keep a real URL per entry so fragment changes preserve the deployment subpath.
function browserHistory(start = 'https://example.com/puff-buddy/?test=1') {
  const entries = [
    { url: 'https://outside.example/', state: null as unknown },
    { url: start, state: null as unknown },
  ]
  let index = 1
  const browser = {
    filters: new Map<string, string>(),
    get location() {
      return new URL(entries[index].url) as unknown as Location
    },
    history: {
      get state() {
        return entries[index].state
      },
      get length() {
        return entries.length
      },
      pushState(state: unknown, _unused: string, path: string) {
        const url = new URL(path, entries[index].url).href
        entries.splice(index + 1, entries.length, { url, state: structuredClone(state) })
        index++
      },
      replaceState(state: unknown, _unused: string, path: string) {
        entries[index] = { url: new URL(path, entries[index].url).href, state: structuredClone(state) }
      },
      go(delta: number) {
        index = Math.max(0, Math.min(entries.length - 1, index + delta))
      },
      back() {
        this.go(-1)
      },
      forward() {
        this.go(1)
      },
    } as History,
  }
  navigate(browser, readView(browser), true)
  return browser
}

test('Back and Forward traverse screens without changing the hosting path or query', () => {
  const browser = browserHistory()
  navigate(browser, { name: 'history' })
  navigate(browser, { name: 'detail', id: 'saved' })
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'history' })
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'session' })
  browser.history.forward()
  browser.history.forward()
  assert.deepEqual(readView(browser), { name: 'detail', id: 'saved' })
  assert.equal(browser.location.pathname, '/puff-buddy/')
  assert.equal(browser.location.search, '?test=1')
})

test('repeated tab taps add no entries and Back can leave the app at the root', () => {
  const browser = browserHistory()
  navigate(browser, { name: 'session' })
  navigate(browser, { name: 'history' })
  navigate(browser, { name: 'history' })
  assert.equal(browser.history.length, 3)
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'session' })
  browser.history.back()
  assert.equal(browser.location.origin, 'https://outside.example')
})

test('History statistics survives reload and Back without taking over a session ID', () => {
  const browser = browserHistory()
  navigate(browser, { name: 'history' })
  const stats: View = { name: 'history', tab: 'statistics' }
  navigate(browser, stats)
  assert.deepEqual(readView(browser), stats)
  assert.deepEqual(readView(browserHistory(browser.location.href)), stats)
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'history' })
  browser.history.forward()
  assert.deepEqual(readView(browser), stats)
  assert.deepEqual(parseView('#/history/statistics'), { name: 'detail', id: 'statistics' })
})

test('strain filters survive Back and Forward but stay out of URLs and persisted state', () => {
  const browser = browserHistory()
  const stats: View = { name: 'history', tab: 'statistics' }
  const filtered: View = { name: 'history', strain: '雪 #4/A+B 25% & Co' }
  navigate(browser, stats)
  navigate(browser, filtered)
  assert.equal(browser.location.hash, '#/history')
  assert.doesNotMatch(JSON.stringify(browser.history.state), /雪|%E9%9B%AA/)
  assert.deepEqual(readView(browserHistory(browser.location.href)), { name: 'history' })
  browser.history.back()
  assert.deepEqual(readView(browser), stats)
  browser.history.forward()
  assert.deepEqual(readView(browser), filtered)
  navigate(browser, { name: 'detail', id: 'saved' })
  assert.doesNotMatch(JSON.stringify(browser.history.state), /雪|%E9%9B%AA/)
  browser.history.back()
  // A new Tracker mounts on sign-out or account changes, with fresh memory.
  browser.filters = new Map()
  assert.deepEqual(readView(browser), { name: 'history' })
  browser.history.forward()
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'history' })
})

test('legacy links and parent entries discard strain names, including malformed ones', () => {
  for (const hash of ['#/history?strain=', '#/history?strain=Sensitive%20Name', '#/history?strain=%E0%A4%A']) {
    assert.deepEqual(parseView(hash), { name: 'history' })
    assert.equal(browserHistory('https://example.com/puff-buddy/' + hash).location.hash, '#/history')
  }
  const browser = browserHistory()
  browser.history.replaceState(
    { puffTracker: { path: '#/history/saved', parents: ['#/history?strain=Sensitive'] } },
    '',
    '#/history/saved',
  )
  navigate(browser, readView(browser), true)
  assert.doesNotMatch(JSON.stringify(browser.history.state), /Sensitive/)
  assert.equal(viewPath({ name: 'history', strain: '  ' }), '#/history')
  assert.deepEqual(parseView('#/history/strain%3Da'), { name: 'detail', id: 'strain=a' })
})

test('changing and clearing a filter creates distinct Back steps with the same safe URL', () => {
  const browser = browserHistory()
  navigate(browser, { name: 'history' })
  navigate(browser, { name: 'history', strain: 'First' })
  navigate(browser, { name: 'history', strain: 'Second' })
  navigate(browser, { name: 'history' })
  for (const strain of ['Second', 'First']) {
    browser.history.back()
    assert.equal(browser.location.hash, '#/history')
    assert.deepEqual(readView(browser), { name: 'history', strain })
  }
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'history' })
})

test('the History button returns from details or edit to the nearest filtered Sessions list', () => {
  const browser = browserHistory()
  const stats: View = { name: 'history', tab: 'statistics' }
  const filtered: View = { name: 'history', strain: 'Blue Dream' }
  navigate(browser, { name: 'history' })
  navigate(browser, stats)
  navigate(browser, filtered)
  navigate(browser, { name: 'detail', id: 'saved' })
  backTo(browser, { name: 'history' })
  assert.deepEqual(readView(browser), filtered)
  browser.history.forward()
  assert.deepEqual(readView(browser), { name: 'detail', id: 'saved' })
  navigate(browser, { name: 'detail', id: 'saved', editing: true })
  backTo(browser, { name: 'history' })
  assert.deepEqual(readView(browser), filtered)
  browser.history.back()
  assert.deepEqual(readView(browser), stats)
})

test('edit cancellation and the History button consume their entries without a navigation loop', () => {
  const browser = browserHistory()
  navigate(browser, { name: 'history' })
  navigate(browser, { name: 'detail', id: 'saved' })
  navigate(browser, { name: 'detail', id: 'saved', editing: true })
  backTo(browser, { name: 'detail', id: 'saved' })
  assert.deepEqual(readView(browser), { name: 'detail', id: 'saved' })
  browser.history.forward()
  assert.equal(readView(browser).name, 'detail')
  backTo(browser, { name: 'history' })
  assert.deepEqual(readView(browser), { name: 'history' })
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'session' })
})

test('Back dismisses a dialog and finishing replaces it instead of reopening it on Back', () => {
  const browser = browserHistory()
  navigate(browser, { name: 'session', dialog: { name: 'finish', id: 'live' } })
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'session' })
  browser.history.forward()
  navigate(browser, { name: 'detail', id: 'live', justFinished: true }, true)
  assert.equal((readView(browser) as Extract<View, { name: 'detail' }>).justFinished, true)
  browser.history.back()
  assert.deepEqual(readView(browser), { name: 'session' })
  navigate(browser, { name: 'session', dialog: { name: 'discard', id: 'live', puff: 2 } })
  backTo(browser, { name: 'session' })
  assert.deepEqual(readView(browser), { name: 'session' })
})

test('a direct detail link reloads in place and the app Back button has a safe fallback', () => {
  const browser = browserHistory('https://example.com/puff-buddy/#/history/saved/edit')
  assert.deepEqual(readView(browser), { name: 'detail', id: 'saved', editing: true })
  backTo(browser, { name: 'detail', id: 'saved' })
  backTo(browser, { name: 'history' })
  assert.deepEqual(readView(browser), { name: 'history' })
  assert.equal(browser.history.length, 2)
})

test('routes round-trip encoded IDs and malformed URLs fall back safely', () => {
  const routes: View[] = [
    { name: 'session' },
    { name: 'history' },
    { name: 'detail', id: 'a/b #?雪', editing: true },
    { name: 'session', dialog: { name: 'finish', id: 'a/b' } },
    { name: 'session', dialog: { name: 'discard', id: 'a/b', puff: 3 } },
  ]
  for (const view of routes) assert.deepEqual(parseView(viewPath(view)), view)
  for (const hash of [
    '',
    '#/unknown',
    '#/history/%E0%A4%A',
    '#/history/id/extra',
    '#/session/id/discard/0',
    '#/session/id/discard/NaN',
  ]) {
    assert.deepEqual(parseView(hash), { name: 'session' })
  }
})

test('navigation after Back discards the old forward branch', () => {
  const browser = browserHistory()
  navigate(browser, { name: 'history' })
  navigate(browser, { name: 'detail', id: 'old' })
  browser.history.back()
  navigate(browser, { name: 'detail', id: 'new' })
  browser.history.forward()
  assert.deepEqual(readView(browser), { name: 'detail', id: 'new' })
  backTo(browser, { name: 'history' })
  assert.deepEqual(readView(browser), { name: 'history' })
})
