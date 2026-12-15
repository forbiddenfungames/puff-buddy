import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canShare, sessionForShare, sessionShareText, shareWithDevice } from '../src/sessionShare'
import type { Session } from '../src/types'

const start = new Date(2026, 11, 7, 22, 45).getTime()
const session: Session = {
  id: 'internal-id',
  date: '2026-12-07',
  strain: { name: 'Blue Dream', type: 'hybrid' },
  grams: 0.5,
  startedAt: start,
  endedAt: start + 35 * 60_000,
  puffs: [
    {
      n: 42,
      startedAt: start,
      events: [
        { id: 'secret-a', kind: 'note', at: start + 3000, text: 'Later note' },
        { id: 'secret-b', kind: 'mood', at: start + 1000, groupId: 'popup', emoji: '😄', label: 'Happy' },
        { id: 'secret-c', kind: 'note', at: start + 1000, groupId: 'popup', text: 'Private\nthought' },
      ],
    },
  ],
}

test('the default share removes all notes, including popup notes, without changing the original', () => {
  const original = structuredClone(session)
  const filtered = sessionForShare(session)
  assert.deepEqual(
    filtered.puffs[0].events.map(e => e.kind),
    ['mood'],
  )
  const text = sessionShareText(filtered)
  assert.match(text, /Blue Dream.*Hybrid/)
  assert.match(text, /22:45 - 23:20.*35m/)
  assert.match(text, /1 puff.*0.5 g/)
  assert.match(text, /😄 Happy/)
  assert.doesNotMatch(text, /note|private|secret-|internal-id|popup|Puff 42/i)
  assert.deepEqual(session, original)
})

test('opted-in notes keep line breaks, chronological order and notes saved with moods', () => {
  const text = sessionShareText(sessionForShare(session, true))
  assert.match(text, /Private\nthought[\s\S]*Later note/)
  assert.equal(text.match(/Later note/g)?.length, 1)
  assert.doesNotMatch(text, /secret-|internal-id|popup/)
  assert.match(sessionShareText({ ...session, puffs: [] }), /0 puffs/)
})

test('native sharing requires file support for images and works with text-only browsers', () => {
  const file = new File(['sample'], 'session.png', { type: 'image/png' })
  const share = async () => {}
  assert.equal(canShare({ text: 'sample' }, {}), false)
  assert.equal(canShare({ text: 'sample' }, { share }), true)
  assert.equal(canShare({ files: [file] }, { share }), false)
  assert.equal(canShare({ files: [file] }, { share, canShare: data => !data?.files }), false)
  assert.equal(canShare({ files: [file] }, { share, canShare: data => data?.files?.[0] === file }), true)
  assert.equal(
    canShare(
      { text: 'sample' },
      {
        share,
        canShare: () => {
          throw new Error()
        },
      },
    ),
    false,
  )
})

test('only an explicit share passes the prepared payload, and cancellation is not a failure', async () => {
  const sent: ShareData[] = []
  const data = { files: [new File(['sample'], 'session.png', { type: 'image/png' })] }
  const result = shareWithDevice(data, {
    share: async value => {
      sent.push(value!)
    },
  })
  assert.deepEqual(sent, [data])
  assert.equal(await result, 'shared')
  const reject = (name: string) => ({
    share: async () => {
      throw new DOMException('', name)
    },
  })
  assert.equal(await shareWithDevice(data, reject('AbortError')), 'cancelled')
  assert.equal(await shareWithDevice(data, reject('NotAllowedError')), 'failed')
})
