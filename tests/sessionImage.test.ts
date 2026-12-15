import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { renderSessionImage } from '../src/sessionImage'
import { fmtDate } from '../src/time'
import type { Session } from '../src/types'

const start = new Date(2026, 11, 7, 23, 45).getTime()
const session: Session = {
  id: 'private-session-id',
  date: '2026-12-07',
  strain: { name: 'Blue Dream', type: 'hybrid' },
  startedAt: start,
  endedAt: start + 80 * 60_000,
  grams: 0.25,
  puffs: [
    {
      n: 5,
      startedAt: start,
      events: [
        { id: 'a', at: start + 120_000, kind: 'note', text: 'Later note' },
        { id: 'b', at: start + 70_000, kind: 'note', text: 'First note\nnext line' },
        { id: 'c', at: start + 90_000, kind: 'mood', emoji: '😄', label: 'Happy' },
        { id: 'd', at: start + 91_000, kind: 'mood', emoji: '😄', label: 'Happy' },
      ],
    },
    { n: 8, startedAt: start + 20 * 60_000, events: [] },
    { n: 9, startedAt: start + 80 * 60_000, events: [] },
  ],
}

// Node has no canvas. Record the text and coordinates sent to the drawing surface.
function drawing(t: TestContext, encode = true) {
  const labels: { text: string; x: number; y: number; font: string }[] = []
  const context = {
    font: '',
    beginPath() {},
    roundRect() {},
    fill() {},
    stroke() {},
    fillRect() {},
    scale() {},
    measureText: (text: string) => ({ width: [...text].length * 10 }),
    fillText(text: string, x: number, y: number) {
      labels.push({ text, x, y, font: this.font })
    },
  }
  const canvas = {
    width: 300,
    height: 150,
    getContext: () => context,
    toBlob(callback: BlobCallback, type: string) {
      callback(encode ? new Blob(['image'], { type }) : null)
    },
  }
  Object.assign(globalThis, {
    document: { createElement: () => canvas },
    getComputedStyle: () => ({ getPropertyValue: () => 'sans-serif' }),
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'getComputedStyle')
  })
  return { labels, canvas }
}

test('a saved session renders History details, proportional puff positions and individual notes in order', async t => {
  const { labels } = drawing(t)
  const original = structuredClone(session)
  assert.equal((await renderSessionImage(session)).type, 'image/png')
  const text = labels.map(label => label.text).join(' ')
  assert.match(text, /23:45 - 01:05 · 1h 20m/)
  const date = labels.find(label => label.text === fmtDate(session.date, { year: true }))!
  assert.equal(labels.find(label => label.text === '1h 20m')!.font, date.font)
  assert.match(labels.find(label => label.text.includes('23:45 - 01:05'))!.font, /^500 15px /)
  assert.match(text, /Blue Dream.*Hybrid.*3 puffs.*0\.25 g/i)
  assert.match(text, /Happy ×2/)
  assert.ok(
    labels.some(label => label.text === 'Puff Buddy'),
    'shared image credits Puff Buddy',
  )
  assert.match(text, /23:46 First note next line 23:47 Later note/)
  assert.doesNotMatch(text, /private-session-id/)
  const x = (puff: string) => labels.find(label => label.text === puff)!.x
  assert.ok(x('3') > x('1'))
  assert.equal((x('2') - x('1')) / (x('3') - x('1')), 0.25)
  assert.deepEqual(session, original)
})

test('long unbroken names and notes wrap without losing text', async t => {
  const { labels } = drawing(t)
  const name = 'X'.repeat(150)
  const text = '🌱'.repeat(180)
  await renderSessionImage({
    ...session,
    strain: { name, type: 'unknown' },
    puffs: [{ n: 1, startedAt: start, events: [{ id: 'n', at: start, kind: 'note', text }] }],
  })
  for (const value of [name, text]) {
    const lines = labels.filter(label => label.text.startsWith([...value][0]))
    assert.ok(lines.length > 1)
    assert.equal(lines.map(line => line.text).join(''), value)
    assert.ok(lines.every((line, i) => i === 0 || line.y > lines[i - 1].y))
  }
})

test('empty saved sessions omit event content', async t => {
  const { labels } = drawing(t)
  await renderSessionImage({ ...session, puffs: [] })
  const text = labels.map(label => label.text).join(' ')
  assert.match(text, /0 puffs/)
  assert.doesNotMatch(text, /Happy|note|📝/i)
})

test('a missing end time does not invent a duration or end time', async t => {
  const { labels } = drawing(t)
  await renderSessionImage({ ...session, endedAt: undefined })
  const text = labels.map(label => label.text).join(' ')
  assert.match(text, /23:45/)
  assert.doesNotMatch(text, /23:45\s*[-–]/)
})

test('oversized exports reject before allocating a large canvas', async t => {
  const { canvas } = drawing(t)
  await assert.rejects(
    renderSessionImage({ ...session, strain: { type: 'unknown', name: 'line\n'.repeat(500) } }),
    RangeError,
  )
  assert.ok(canvas.height <= 150)
})

test('a failed PNG encoding rejects so sharing can fall back to text', async t => {
  drawing(t, false)
  await assert.rejects(renderSessionImage(session), /PNG/)
})
