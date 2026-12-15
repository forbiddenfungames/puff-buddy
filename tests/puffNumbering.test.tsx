import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { PuffCarousel } from '../src/components/PuffCarousel'
import { PuffSummary } from '../src/components/PuffSummary'
import { discardSessionPuff, lastPuffNumber } from '../src/sessionPuffs'
import { sessionsToCSV } from '../src/dataio'
import { sessionBlocks } from '../src/readable'
import type { Session } from '../src/types'

const initial = (): Session => ({
  id: 'numbering',
  date: '2026-09-14',
  strain: { name: 'Test', type: 'hybrid' },
  grams: 0.5,
  startedAt: 1000,
  puffs: [1, 2, 3, 4].map(n => ({ n, startedAt: n * 1000, events: [] })),
})
function checkNumbers(session: Session) {
  const html = renderToStaticMarkup(
    createElement(PuffCarousel, {
      puffs: session.puffs,
      selectedN: session.puffs.at(-1)!.n,
      onSelect: () => {},
    }),
  )
  assert.deepEqual(
    [...html.matchAll(/aria-label="Puff (\d+),/g)].map(m => Number(m[1])),
    session.puffs.map((_, i) => i + 1),
  )
  assert.ok(html.includes(`Puff ${session.puffs.length} of ${session.puffs.length}`))
  const headings = sessionBlocks(session).filter(b => b.t === 'heading' && b.text.startsWith('Puff '))
  assert.deepEqual(
    headings.map(b => ('text' in b ? b.text.split(' ')[1] : '')),
    session.puffs.map((_, i) => String(i + 1)),
  )
  const csv = sessionsToCSV([session]).trim().split('\r\n').slice(1)
  assert.deepEqual(
    csv.map(row => Number(row.split(',')[7])),
    session.puffs.map((_, i) => i + 1),
  )
}
test('discarding puff 4 makes the next puff display as 4', () => {
  const session = discardSessionPuff(initial(), 4)
  session.puffs.push({ n: lastPuffNumber(session) + 1, startedAt: 5000, events: [] })
  checkNumbers(session)
})
test('middle and repeated deletions renumber later puffs without changing their identities', () => {
  const session = discardSessionPuff(discardSessionPuff(initial(), 2), 1)
  assert.deepEqual(
    session.puffs.map(p => p.n),
    [3, 4],
  )
  checkNumbers(session)
  const html = renderToStaticMarkup(createElement(PuffSummary, { puff: session.puffs[0], number: 1 }))
  assert.match(html, /Puff 1 recap/)
})
