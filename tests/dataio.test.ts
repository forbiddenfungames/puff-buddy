import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { StrainPicker } from '../src/components/StrainPicker'
import { LiveScreen } from '../src/screens/LiveScreen'
import * as backups from '../src/dataio'
import { exportJSON, parseImport, sessionsToCSV } from '../src/dataio'
import { historyBlocks, sessionBlocks, toHTML, toMarkdown } from '../src/readable'
import type { Session } from '../src/types'

const note = { id: 'note', kind: 'note' as const, text: 'felt <calm>', at: 3000 }
const mood = { id: 'mood', kind: 'mood' as const, emoji: '😌', label: 'Relaxed', at: 2000 }
const puff = { n: 1, startedAt: 1000, endedAt: 4000, events: [mood, note] }
const session: Session = {
  id: 'legacy/雪 #4',
  date: '2024-02-29',
  strain: { name: 'Test', type: 'hybrid' },
  grams: 0.5,
  startedAt: 1000,
  endedAt: 4000,
  puffs: [puff],
}

test('legacy arrays, original envelopes and edited backups preserve event identities', () => {
  const edited = { ...session, lastPuff: 5, puffs: [{ ...puff, n: 4 }] }
  const exported = exportJSON({ version: 1, active: null, sessions: [edited] })
  assert.equal(JSON.parse(exported).app, 'puff-tracker')
  for (const raw of [
    JSON.stringify([edited]),
    JSON.stringify({ sessions: [edited] }),
    exported,
    ...['puff-tracker', 'sesh'].map(app => JSON.stringify({ app, version: 1, sessions: [edited] })),
  ]) {
    assert.deepEqual(parseImport(raw), { sessions: [edited], active: null })
  }
})

test('invalid calendar dates and out-of-range timestamps are rejected before rendering', () => {
  const invalid = [
    { date: '2025-02-29' },
    { date: 'not a date' },
    { startedAt: 1e18 },
    { endedAt: -1e18 },
    { puffs: [{ ...puff, startedAt: -1e18 }] },
    { puffs: [{ ...puff, endedAt: 1e18 }] },
    { puffs: [{ ...puff, events: [{ ...note, at: 1e18 }] }] },
  ]
  for (const change of invalid) {
    assert.throws(() => parseImport(JSON.stringify([{ ...session, ...change }])), /invalid session/)
  }
})

test('malformed nested fields and IDs cannot hide extra data or overwrite other entries', () => {
  const invalid = [
    { id: '   ' },
    { id: '\ud800' },
    { id: 'bad\nid' },
    { puffs: [null], lastPuff: 1 },
    { strain: { ...session.strain, custom: 'false' } },
    { strain: { ...session.strain, extra: { private: true } } },
    { puffs: [{ ...puff, events: [note, { ...note, text: 'different' }] }] },
    { puffs: [{ ...puff, events: [{ ...note, groupId: {} }] }] },
    { puffs: [{ ...puff, events: [{ ...mood, text: 'unexpected note' }] }] },
    { puffs: [{ ...puff, events: [{ ...note, text: 'x'.repeat(300_000) }] }] },
    { puffs: [{ ...puff, n: Number.MAX_SAFE_INTEGER }] },
  ]
  for (const change of invalid) {
    assert.throws(() => parseImport(JSON.stringify([{ ...session, ...change }])), /invalid session/)
  }
  assert.throws(() => parseImport(JSON.stringify([session, session])), /duplicate/i)
  assert.throws(
    () => parseImport(JSON.stringify({ sessions: [session], active: { ...session, endedAt: undefined } })),
    /duplicate/i,
  )
  assert.throws(
    () => parseImport(JSON.stringify({ sessions: [], active: { ...session, puffs: [] } })),
    /invalid session/,
  )
})

test('encoded session, puff and event IDs must fit before any cloud writes begin', () => {
  const invalid = [
    { ...session, id: '雪'.repeat(166), puffs: [] },
    { ...session, id: '雪'.repeat(165), puffs: [{ ...puff, events: [] }] },
    { ...session, id: '雪'.repeat(100), puffs: [{ ...puff, events: [{ ...note, id: '雪'.repeat(100) }] }] },
  ]
  for (const value of invalid) {
    assert.throws(() => parseImport(JSON.stringify([value])), /invalid session/)
    assert.equal(backups.isSession(value), false)
  }
})

test('unsupported versions and unrelated exports cannot be mistaken for this journal', () => {
  for (const metadata of [{ version: 2 }, { app: 'another-app' }]) {
    assert.throws(() => parseImport(JSON.stringify({ ...metadata, sessions: [session] })), /Puff Buddy/)
  }
})

test('input limits cover multibyte backups and excessive timeline lengths', () => {
  assert.throws(() => parseImport(JSON.stringify({ sessions: [], padding: '雪'.repeat(5_600_000) })), /too large/i)
  const puffs = Array.from({ length: 10_001 }, (_, i) => ({ n: i + 1, startedAt: 1000, events: [] }))
  assert.throws(() => parseImport(JSON.stringify([{ ...session, puffs }])), /invalid session|too large/i)
  assert.throws(() => parseImport(JSON.stringify(Array(10_001).fill(session))), /too large/i)
})

test('JSON indentation alone cannot push a restorable journal over the file limit', () => {
  const text = 'x'.repeat(1780)
  const events = Array.from({ length: 8800 }, (_, i) => ({ ...note, id: String(i), text }))
  const large = { ...session, puffs: [{ ...puff, events }] }
  const raw = exportJSON({ version: 1, active: null, sessions: [large] })
  const restored = parseImport(raw).sessions[0].puffs[0].events
  assert.equal(restored.length, 8800)
  assert.deepEqual(restored[8799], { ...note, id: '8799', text })
})

test('all journal inputs accept up to the size their own backup can restore', () => {
  const setup = renderToStaticMarkup(
    createElement(StrainPicker, {
      value: null,
      sessions: [],
      query: '',
      onChange: () => {},
      onQueryChange: () => {},
    }),
  )
  const active = { ...session, endedAt: undefined, puffs: [{ ...puff, endedAt: undefined }] }
  const live = renderToStaticMarkup(
    createElement(LiveScreen, {
      session: active,
      onOpenDialog: () => {},
      onCloseDialog: () => {},
      onMood: () => {},
      onNote: () => {},
      onRemove: () => {},
      onAnother: () => {},
      onDone: () => true,
      onDiscardPuff: () => true,
    }),
  )
  const strainLimit = Number(setup.match(/<input[^>]*maxlength="(\d+)"/i)?.[1])
  const noteLimits = Array.from(live.matchAll(/<textarea[^>]*maxlength="(\d+)"/gi), match => Number(match[1]))
  assert.ok(strainLimit > 0)
  assert.equal(noteLimits.length, 2)
  assert.equal(noteLimits[0], noteLimits[1])
  const large = {
    ...active,
    strain: { name: 'Y'.repeat(strainLimit), type: 'unknown' as const, custom: true },
    puffs: [{ ...active.puffs[0], events: [{ ...note, text: '雪'.repeat(noteLimits[0]) }] }],
  }
  assert.deepEqual(
    parseImport(exportJSON({ version: 1, active: large, sessions: [] })).active,
    JSON.parse(JSON.stringify(large)),
  )
  assert.throws(() =>
    parseImport(JSON.stringify([{ ...large, strain: { ...large.strain, name: large.strain.name + 'x' } }])),
  )
  large.puffs[0].events[0].text += 'x'
  assert.throws(() => parseImport(JSON.stringify([large])))
})

test('existing oversized guest records stay accessible without allowing malformed dates', () => {
  const large = { ...session, puffs: [{ ...puff, events: [{ ...note, text: 'a'.repeat(300_000) }] }] }
  assert.equal(typeof backups.parseStoredData, 'function')
  assert.deepEqual(backups.parseStoredData(JSON.stringify({ sessions: [large] })).sessions, [large])
  assert.throws(() => backups.parseStoredData(JSON.stringify([{ ...large, startedAt: 1e18 }])), /invalid session/)
})

test('spreadsheet exports neutralize formulas in all text fields and keep CSV quoting intact', () => {
  const unsafe = {
    ...session,
    id: '=1+1',
    strain: { ...session.strain, name: '+test' },
    puffs: [
      {
        ...puff,
        events: [
          { ...mood, emoji: '@test', label: '-test' },
          { ...note, text: ' \t=SUM(1,2)"' },
        ],
      },
    ],
  }
  const [, moodRow, noteRow] = sessionsToCSV([unsafe]).trim().split('\r\n')
  assert.ok(moodRow.startsWith("'=1+1,2024-02-29,'+test,hybrid,0.5,"))
  assert.ok(moodRow.endsWith(",mood,'@test,'-test,"))
  assert.ok(noteRow.endsWith(',note,,,"\' \t=SUM(1,2)"""'))
  for (const text of ['=1+2', '\t@test', '\ttext', '  +1', '\uFEFF-10', '＝1+1']) {
    const csv = sessionsToCSV([{ ...session, puffs: [{ ...puff, events: [{ ...note, text }] }] }])
    assert.ok(csv.includes(",note,,,'" + text + '\r\n'))
  }
  assert.ok(sessionsToCSV([session]).endsWith(',note,,,felt <calm>\r\n'))
})

test('readable copies keep a separate line per mood and note from the same popup', () => {
  const grouped = {
    ...session,
    puffs: [
      {
        ...puff,
        events: [
          { ...mood, groupId: 'popup' },
          { ...note, groupId: 'popup' },
        ],
      },
    ],
  }
  for (const blocks of [sessionBlocks(grouped), historyBlocks([grouped])]) {
    assert.match(toMarkdown(blocks), /- \+0:01 😌 Relaxed\n- \+0:02 📝 felt <calm>/)
    assert.ok(toHTML(blocks).includes('<li>+0:02 📝 felt &lt;calm&gt;</li>'))
  }
})

test('downloaded and copied history use the Puff Buddy name', () => {
  const history = historyBlocks([session])
  assert.match(toMarkdown(history), /^# Puff Buddy log\n/)
  assert.match(toHTML(history), /^<h1>Puff Buddy log<\/h1>/)
})
