import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { parseGrams } from '../src/grams'
import { loadSetupDraft, saveSetupDraft } from '../src/setupDraft'
import { SetupScreen } from '../src/screens/SetupScreen'
import type { Session } from '../src/types'

test('grams accept positive decimals with a comma or dot and no fixed step', () => {
  for (const text of ['0,37', '0.37', ',37', '.37', ' 0,37 ']) {
    assert.equal(parseGrams(text), 0.37, text)
  }
  assert.equal(parseGrams('1,25'), 1.25)
  assert.equal(parseGrams('2'), 2)
  assert.equal(parseGrams('0.01'), 0.01)
})

test('grams reject incomplete, nonpositive and malformed amounts instead of saving a partial value', () => {
  for (const text of ['', ' ', ',', '.', '0', '0,0', '-1', '1,', '1.2.3', '1,2.3', '1g', '1e3', '9'.repeat(310)]) {
    assert.equal(parseGrams(text), null, text)
  }
})

const history: Session[] = [
  {
    id: 'saved',
    date: '2026-12-06',
    startedAt: 2000,
    endedAt: 3000,
    puffs: [],
    strain: { name: 'Old Strain', type: 'hybrid' },
    grams: 0.88,
  },
]

const storage = new Map<string, string>()
beforeEach(() => {
  storage.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
  })
})

function setup(sessions: Session[] = [], userId?: string) {
  return renderToStaticMarkup(<SetupScreen sessions={sessions} userId={userId} onStart={() => {}} />).split('<form')[1]
}

test('the form has plain labels and never uses history as a substitute for entered values', () => {
  for (const html of [setup(), setup(history)]) {
    assert.doesNotMatch(html, />0[123]</)
    assert.match(html, /role="combobox"/)
    assert.match(html, /id="session-grams"[^>]*type="text"[^>]*inputMode="decimal"[^>]*value=""/i)
    assert.doesNotMatch(html, /aria-pressed="true"|0\.88 g/)
    assert.match(html, /type="submit"[^>]*disabled/)
  }
})

const custom = { name: 'My Garden', type: 'unknown', custom: true } as const

test('only an incomplete session describes its submit button with a hint', () => {
  const missing = setup()
  assert.match(missing, /type="submit"[^>]*aria-describedby="setup-hint"/)
  assert.match(missing, /id="setup-hint">[^<]+/)

  saveSetupDraft({ strain: custom, grams: '0' })
  const invalid = setup()
  assert.match(invalid, /aria-invalid="true"[^>]*aria-describedby="setup-hint"/)
  assert.match(invalid, /id="setup-hint">Enter a positive amount/)

  saveSetupDraft({ grams: '0.5' })
  assert.doesNotMatch(setup(), /(?:id|aria-describedby)="setup-hint"/)
})

test('New session links to Leafly only for the selected strain', () => {
  assert.doesNotMatch(setup(), /Open in Leafly/)

  saveSetupDraft({ strain: { name: 'Blue Dream', type: 'hybrid' } })
  const html = setup()
  assert.match(html, /aria-label="Open in Leafly"/)
  assert.match(html, /href="https:\/\/www\.leafly\.com\/strains\/blue-dream"/)

  saveSetupDraft({ query: 'My' })
  assert.doesNotMatch(setup(), /Open in Leafly/)

  saveSetupDraft({ strain: custom, query: null })
  assert.match(setup(), /href="https:\/\/www\.leafly\.com\/search\?q=My\+Garden"/)
})

test('refresh restores edits before starting a session, even when history changes', () => {
  saveSetupDraft({ strain: custom, query: null })
  saveSetupDraft({ grams: '0,37' })
  for (const html of [setup(), setup(history)]) {
    assert.match(html, />My Garden</)
    assert.match(html, />Change</)
    assert.match(html, /id="session-grams"[^>]*value="0,37"/)
    assert.match(html, /aria-pressed="true">0\.37 g<\/button>/)
    assert.doesNotMatch(html, /Old Strain|0\.88 g|type="submit"[^>]*disabled/)
  }
})

test('3.5 g is available only as a manually entered amount', () => {
  assert.doesNotMatch(setup(), />3\.5 g<\/button>/)
  saveSetupDraft({ grams: '3,5', strain: custom })
  const html = setup()
  assert.match(html, /aria-pressed="true">3\.5 g<\/button>/)
  assert.doesNotMatch(html, /type="submit"[^>]*disabled/)
})

test('the last entered amount stays selected in ascending numeric order', () => {
  for (const [grams, position] of [
    ['0.1', 0],
    ['0,37', 1],
    ['1.75', 4],
    ['10', 5],
  ] as const) {
    saveSetupDraft({ grams })
    const buttons = [...setup().matchAll(/aria-pressed="(true|false)">([\d.]+) g<\/button>/g)]
    assert.equal(buttons[position][1], 'true', grams)
    assert.equal(buttons[position][2], grams.replace(',', '.'))
  }
})

test('the last amount replaces the previous shortcut and never duplicates a standard preset', () => {
  saveSetupDraft({ grams: '0.0000001' })
  assert.match(setup(), /aria-pressed="true">0\.0000001 g<\/button>/)
  saveSetupDraft({ grams: '0.5' })
  const html = setup(history)
  assert.equal(html.match(/>0\.5 g<\/button>/g)?.length, 1)
  assert.match(html, /aria-pressed="true">0\.5 g<\/button>/)
  assert.doesNotMatch(html, /0\.0000001 g|0\.88 g/)
})

test('switching accounts and signing out restore separate form values', () => {
  saveSetupDraft({ strain: custom, grams: '0.75' })
  saveSetupDraft({ strain: { name: 'Blue Dream', type: 'hybrid' }, grams: '1' }, 'alice')
  assert.match(setup([], 'alice'), />Blue Dream</)
  assert.match(setup([], 'alice'), /aria-pressed="true">1 g</)
  assert.doesNotMatch(setup(history, 'bob'), /My Garden|Blue Dream|aria-pressed="true"/)
  assert.match(setup(), />My Garden</)
  assert.match(setup(), /aria-pressed="true">0\.75 g</)
})

test('a partial search and cleared amount stay unselected across reloads', () => {
  saveSetupDraft({ strain: custom, grams: '0.75' })
  saveSetupDraft({ query: 'Blue', grams: '' })
  const html = setup(history)
  assert.match(html, /role="combobox"[^>]*value="Blue"/)
  assert.doesNotMatch(html, /aria-pressed="true"|>Change</)
  assert.match(html, /type="submit"[^>]*disabled/)
  saveSetupDraft({ query: '', grams: '0,' })
  assert.deepEqual(loadSetupDraft(), { strain: custom, query: '', grams: '0,' })
  assert.match(setup(), /aria-invalid="true"/)
})

test('broken or blocked storage leaves a usable form', () => {
  saveSetupDraft({ grams: '1' })
  for (const key of storage.keys()) storage.set(key, '{')
  assert.match(setup(), /role="combobox"/)
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('blocked')
    },
  })
  assert.doesNotThrow(() => saveSetupDraft({ grams: '1' }))
  assert.match(setup(), /role="combobox"/)
})
