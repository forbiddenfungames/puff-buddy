import './register'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Feed } from '../../src/components/Feed'
import type { PuffEvent } from '../../src/types'
import { resetBrowser } from './helpers'

afterEach(resetBrowser)

const happy: PuffEvent = { id: 'happy', at: 0, kind: 'mood', emoji: '😊', label: 'Happy', groupId: 'popup' }
const relaxed: PuffEvent = { id: 'relaxed', at: 0, kind: 'mood', emoji: '😌', label: 'Relaxed', groupId: 'popup' }
const note: PuffEvent = { id: 'note', at: 0, kind: 'note', text: 'ears feel warm', groupId: 'popup' }
const typed = (id: string, at: number): PuffEvent => ({ id, at, kind: 'note', text: id })

const cases: { entry: string; events: PuffEvent[]; title: string; copy: string; action: string }[] = [
  {
    entry: 'one emotion',
    events: [happy],
    title: 'Remove this emotion?',
    copy: 'This emotion will be removed.',
    action: 'Remove emotion',
  },
  {
    entry: 'several emotions',
    events: [happy, relaxed],
    title: 'Remove these emotions?',
    copy: 'These emotions will be removed.',
    action: 'Remove emotions',
  },
  {
    entry: 'a note with emotions',
    events: [happy, relaxed, note],
    title: 'Remove this note?',
    copy: 'This note and its emotions will be removed.',
    action: 'Remove note',
  },
  {
    entry: 'a note',
    events: [note],
    title: 'Remove this note?',
    copy: 'This note will be removed.',
    action: 'Remove note',
  },
  {
    entry: 'notes grouped by time',
    events: [typed('a', 0), typed('b', 1000)],
    title: 'Remove these notes?',
    copy: 'These notes will be removed.',
    action: 'Remove notes',
  },
]

for (const { entry, events, title, copy, action } of cases) {
  test(`removing ${entry} asks about exactly that`, async () => {
    const user = userEvent.setup()
    const removed: string[] = []
    render(<Feed events={events} since={0} onRemove={id => removed.push(id)} />)
    await user.click(screen.getByRole('button', { name: /^Remove / }))
    const dialog = screen.getByRole('dialog', { name: title })
    assert.ok(within(dialog).getByText(copy))
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    assert.equal(removed.length, 0)

    await user.click(screen.getByRole('button', { name: /^Remove / }))
    await user.click(within(dialog).getByRole('button', { name: action }))
    assert.deepEqual(
      removed,
      events.map(event => event.id),
    )
    assert.ok(!screen.queryByRole('dialog'))
  })
}
