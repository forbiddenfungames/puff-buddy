import './register'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DeviceTracker } from '../../src/DeviceTracker'
import type { Session, Store } from '../../src/types'
import { guestAuth, resetBrowser } from './helpers'

afterEach(resetBrowser)

const KEY = 'puff-tracker.v1'
const savedJournal = (): Store => JSON.parse(localStorage.getItem(KEY) ?? 'null') as Store
const openGuestJournal = () => render(<DeviceTracker auth={guestAuth} visible onUnsavedChange={() => {}} />)

const evening = new Date(2026, 8, 1, 20, 0).getTime()
const minutes = (n: number) => n * 60_000
const northernLights: Session = {
  id: 'northern-lights',
  date: '2026-09-01',
  strain: { name: 'Northern Lights', type: 'indica' },
  grams: 1,
  startedAt: evening,
  endedAt: evening + minutes(20),
  puffs: [
    {
      n: 1,
      startedAt: evening,
      endedAt: evening + minutes(10),
      events: [{ id: 'mood', at: evening + minutes(1), kind: 'mood', emoji: '😌', label: 'Relaxed' }],
    },
    {
      n: 2,
      startedAt: evening + minutes(10),
      endedAt: evening + minutes(20),
      events: [{ id: 'note', at: evening + minutes(11), kind: 'note', text: 'second puff note' }],
    },
  ],
}

/** Opens the journal as a returning visitor would find it. */
function openSavedJournal(store: Partial<Store>, hash = '') {
  localStorage.setItem(KEY, JSON.stringify({ version: 1, sessions: [], active: null, ...store }))
  history.replaceState(null, '', '/' + hash)
  return openGuestJournal()
}

const liveFooter = () => within(document.querySelector<HTMLElement>('.live-foot')!)

async function startSession(user: ReturnType<typeof userEvent.setup>, strain: string, grams: string) {
  await user.type(screen.getByRole('combobox', { name: 'Strain' }), strain)
  await user.click(await screen.findByRole('option', { name: new RegExp(`Use “${strain}” as a custom strain`) }))
  await user.type(screen.getByLabelText('Total grams'), grams)
  await user.click(screen.getByRole('button', { name: /Log first puff/ }))
  await screen.findByRole('heading', { name: strain, level: 1 })
}

test('a guest logs moods and a note, takes another puff, finishes and finds the session in History', async () => {
  const user = userEvent.setup()
  openGuestJournal()
  assert.ok(screen.getByRole('heading', { name: 'New session' }))
  assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: /Log first puff/ }).disabled, true)

  await startSession(user, 'Garden Mix', '0,5')
  assert.equal(location.hash, '#/session')
  assert.equal(savedJournal().active?.grams, 0.5)

  await user.click(screen.getByRole('button', { name: 'Good' }))
  const moods = screen.getByRole('dialog', { name: 'How are you feeling?' })
  await user.click(within(moods).getByRole('button', { name: /^Happy\./ }))
  await user.click(within(moods).getByRole('button', { name: /^Happy, tapped 1 time\./ }))
  await user.click(within(moods).getByRole('button', { name: /^Relaxed\./ }))
  await user.type(within(moods).getByLabelText(/Add a note/), 'ears feel warm')
  assert.match(within(moods).getByRole('status').textContent, /3 new taps/)
  await user.click(within(moods).getByRole('button', { name: 'Done' }))

  const feed = document.querySelector('.feed')
  assert.ok(feed)
  assert.match(feed.textContent, /Happy\s*×2/)
  assert.match(feed.textContent, /Relaxed/)
  assert.match(feed.textContent, /ears feel warm/)
  const firstPuff = savedJournal().active?.puffs[0].events ?? []
  assert.deepEqual(
    firstPuff.map(event => event.kind),
    ['mood', 'mood', 'mood', 'note'],
  )
  assert.equal(new Set(firstPuff.map(event => event.groupId)).size, 1, 'one submission shares a group')

  await user.click(screen.getByRole('button', { name: 'Another puff' }))
  assert.match(screen.getByText(/^Puff 2 of 2$/).textContent, /Puff 2 of 2/)
  assert.equal(savedJournal().active?.puffs.length, 2)
  assert.equal(typeof savedJournal().active?.puffs[0].endedAt, 'number')

  await user.click(screen.getByRole('button', { name: 'Finish session' }))
  assert.match(location.hash, /^#\/session\/[0-9a-f]{32}\/finish$/)
  const finish = screen.getByRole('dialog', { name: 'End this session?' })
  await user.click(within(finish).getByRole('button', { name: 'End session' }))

  await screen.findByText('Session saved.')
  assert.match(location.hash, /^#\/history\/[0-9a-f]{32}$/)
  const journal = savedJournal()
  assert.equal(journal.active, null)
  assert.equal(journal.sessions.length, 1)
  assert.equal(journal.sessions[0].puffs.length, 2)
  assert.equal(journal.sessions[0].endedAt, journal.sessions[0].puffs[1].endedAt)

  await user.click(screen.getByRole('button', { name: /^History/ }))
  const card = screen.getByRole('heading', { name: 'Garden Mix', level: 2 }).closest('article')
  assert.ok(card)
  assert.match(card.textContent, /2 puffs/)
  assert.match(card.textContent, /0\.5 g/)
  assert.match(card.textContent, /ears feel warm/)
})

test('Keep going and the browser Back button both close the finish dialog without ending the session', async () => {
  const user = userEvent.setup()
  openGuestJournal()
  await startSession(user, 'Garden Mix', '1')

  await user.click(screen.getByRole('button', { name: 'Finish session' }))
  await user.click(
    within(screen.getByRole('dialog', { name: 'End this session?' })).getByRole('button', { name: 'Keep going' }),
  )
  await waitFor(() => assert.equal(location.hash, '#/session'))
  assert.ok(!screen.queryByRole('dialog', { name: 'End this session?' }))

  await user.click(screen.getByRole('button', { name: 'Finish session' }))
  assert.ok(screen.getByRole('dialog', { name: 'End this session?' }))
  act(() => history.back())
  await waitFor(() => assert.ok(!screen.queryByRole('dialog', { name: 'End this session?' })))
  assert.equal(location.hash, '#/session')
  assert.ok(savedJournal().active, 'the session is still running')
  assert.deepEqual(savedJournal().sessions, [])
})

test('the only puff cannot be discarded, and discarding the current puff returns to the previous one', async () => {
  const user = userEvent.setup()
  openGuestJournal()
  await startSession(user, 'Garden Mix', '1')
  assert.equal(liveFooter().getByRole<HTMLButtonElement>('button', { name: 'Discard Puff' }).disabled, true)
  assert.ok(screen.getByText(/Keep at least one puff while the session is active/))

  await user.click(screen.getByRole('button', { name: 'Another puff' }))
  await user.type(screen.getByRole('textbox', { name: 'Note' }), 'a note on the second puff')
  await user.click(screen.getByRole('button', { name: 'Add note' }))
  assert.equal(savedJournal().active?.puffs[1].events.length, 1)

  await user.click(liveFooter().getByRole('button', { name: 'Discard Puff' }))
  assert.match(location.hash, /^#\/session\/[0-9a-f]{32}\/discard\/2$/)
  const confirm = screen.getByRole('dialog', { name: 'Discard puff 2?' })
  assert.match(confirm.textContent, /You’ll continue from puff 1/)
  await user.click(within(confirm).getByRole('button', { name: 'Discard Puff' }))

  await waitFor(() => assert.equal(location.hash, '#/session'))
  assert.ok(screen.getByText('first puff of the session'))
  const session = savedJournal().active
  assert.deepEqual(
    session?.puffs.map(p => [p.n, p.endedAt, p.events.length]),
    [[1, undefined, 0]],
  )
  assert.equal(session?.lastPuff, 2, 'the discarded number stays allocated')
})

test('a saved session can lose a puff in Edit, then be resumed from History', async () => {
  const user = userEvent.setup()
  openSavedJournal({ sessions: [northernLights] }, '#/history')
  const card = screen.getByRole('heading', { name: 'Northern Lights', level: 2 }).closest('article')!
  await user.click(within(card).getByRole('button', { name: 'Edit session' }))
  assert.equal(location.hash, '#/history/northern-lights/edit')

  await user.click(screen.getByRole('button', { name: 'Delete puff 1' }))
  assert.ok(screen.getByText('1 puff marked for deletion'))
  assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: 'Resume session' }).disabled, true)
  await user.click(screen.getByRole('button', { name: 'Undo deletion of puff 1' }))
  assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled, true)

  await user.click(screen.getByRole('button', { name: 'Delete puff 1' }))
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await screen.findByText('Session changes saved.')
  assert.equal(location.hash, '#/history/northern-lights')
  assert.deepEqual(
    savedJournal().sessions[0].puffs.map(p => p.n),
    [2],
  )
  assert.equal(savedJournal().sessions[0].lastPuff, 2)

  await user.click(screen.getByRole('button', { name: 'Edit session' }))
  await user.click(screen.getByRole('button', { name: 'Resume session' }))
  await screen.findByRole('heading', { name: 'Northern Lights', level: 1 })
  assert.equal(location.hash, '#/session')
  const journal = savedJournal()
  assert.deepEqual(journal.sessions, [])
  assert.deepEqual(
    journal.active?.puffs.map(p => [p.n, p.endedAt]),
    [[2, undefined]],
  )
  assert.equal(journal.active?.endedAt, undefined)
})

test('deleting a session asks first, then returns to an empty History', async () => {
  const user = userEvent.setup()
  openSavedJournal({ sessions: [northernLights] }, '#/history/northern-lights/edit')
  await user.click(screen.getByRole('button', { name: 'Delete session' }))
  const confirm = screen.getByRole('dialog', { name: 'Delete session?' })
  await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
  assert.equal(savedJournal().sessions.length, 1)

  await user.click(screen.getByRole('button', { name: 'Delete session' }))
  await user.click(within(confirm).getByRole('button', { name: 'Delete permanently' }))
  await screen.findByText('No finished sessions yet.')
  assert.equal(location.hash, '#/history')
  assert.deepEqual(savedJournal().sessions, [])
})

test('a link to a session that no longer exists opens History instead', async () => {
  openSavedJournal({ sessions: [northernLights] }, '#/history/deleted-elsewhere')
  await waitFor(() => assert.equal(location.hash, '#/history'))
  assert.ok(screen.getByRole('heading', { name: 'Northern Lights', level: 2 }))
})

test('reloading restores the session in progress with its entries', async () => {
  const user = userEvent.setup()
  const first = openGuestJournal()
  await startSession(user, 'Garden Mix', '1')
  await user.type(screen.getByRole('textbox', { name: 'Note' }), 'before the reload')
  await user.click(screen.getByRole('button', { name: 'Add note' }))
  first.unmount()

  openGuestJournal()
  assert.ok(screen.getByRole('heading', { name: 'Garden Mix', level: 1 }))
  assert.match(document.querySelector('.feed')?.textContent ?? '', /before the reload/)
})

test('Clear device history removes the guest journal after confirmation', async () => {
  const user = userEvent.setup()
  openSavedJournal({ sessions: [northernLights] }, '#/settings')
  assert.ok(screen.getByText(/This browser has 1 session, 2 puffs, 1 note/))
  await user.click(screen.getByRole('button', { name: 'Clear device history' }))
  const confirm = screen.getByRole('dialog', { name: 'Clear device history?' })
  await user.click(within(confirm).getByRole('button', { name: 'Clear device history' }))

  await screen.findByText(/Guest sessions live in this browser/)
  assert.equal(localStorage.getItem(KEY), null)
  assert.equal(location.hash, '#/settings')
  const cleared = 'Guest history and the saved draft were cleared.'
  assert.equal(screen.getByText(cleared).getAttribute('role'), 'status')

  await user.click(screen.getByRole('button', { name: /^History/ }))
  await user.click(screen.getByRole('button', { name: 'Account' }))
  await user.click(screen.getByRole('button', { name: 'Settings' }))
  assert.ok(screen.getByRole('button', { name: 'Clear device history' }))
  assert.ok(!screen.queryByText(cleared), 'the confirmation does not linger after leaving Settings')
})

test('Clear device history reports a failure when another tab changed the journal', async () => {
  const user = userEvent.setup()
  openSavedJournal({ sessions: [northernLights] }, '#/settings')
  localStorage.setItem(KEY, JSON.stringify({ version: 1, active: null, sessions: [] }))
  await user.click(screen.getByRole('button', { name: 'Clear device history' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Clear device history' }))

  assert.match(screen.getByRole('alert').textContent, /Device history changed in another tab/)
  assert.ok(!screen.queryByText(/were cleared/))
  assert.notEqual(localStorage.getItem(KEY), null)
})

test('a journal changed in another tab raises a storage warning with a backup of this tab', async () => {
  const user = userEvent.setup()
  openGuestJournal()
  await startSession(user, 'Garden Mix', '1')
  assert.ok(!screen.queryByText('Storage needs attention'))

  const other = JSON.stringify({ version: 1, active: null, sessions: [northernLights] })
  localStorage.setItem(KEY, other)
  await user.type(screen.getByRole('textbox', { name: 'Note' }), 'only in this tab')
  await user.click(screen.getByRole('button', { name: 'Add note' }))

  assert.ok(screen.getByText('Storage needs attention'))
  assert.ok(screen.getByText(/Changes are only in this tab/))
  assert.ok(screen.getByRole('button', { name: 'Download backup' }))
  assert.equal(localStorage.getItem(KEY), other, 'the other tab’s journal is not overwritten')
})
