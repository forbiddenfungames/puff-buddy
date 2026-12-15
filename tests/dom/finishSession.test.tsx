import './register'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FinishSessionDialog } from '../../src/components/FinishSessionDialog'
import { localDateTime } from '../../src/sessionTiming'
import type { Session } from '../../src/types'
import { resetBrowser } from './helpers'

afterEach(resetBrowser)

const minutes = (n: number) => n * 60_000

/** A session whose first puff was `ago` minutes back and whose last note came `quiet` minutes back. */
function session(ago: number, quiet: number): Session {
  const startedAt = Date.now() - minutes(ago)
  return {
    id: 'live',
    date: '2026-10-10',
    strain: { name: 'Blue Dream', type: 'hybrid' },
    grams: 0.5,
    startedAt,
    puffs: [
      { n: 1, startedAt, events: [{ id: 'note', at: Date.now() - minutes(quiet), kind: 'note', text: 'last entry' }] },
    ],
  }
}

function openDialog(live: Session, onDone: (endedAt?: number) => boolean | Promise<boolean> = () => true) {
  const calls: (number | undefined)[] = []
  let closed = 0
  render(
    <FinishSessionDialog
      session={live}
      onCloseDialog={() => {
        closed++
      }}
      onDone={endedAt => {
        calls.push(endedAt)
        return onDone(endedAt)
      }}
    />,
  )
  return { calls, closed: () => closed, lastActivity: live.puffs[0].events[0].at }
}

/** Fills the end date and time the way the dialog shows them: local time, to the minute. */
function enterEnd(at: number) {
  const [date, time] = localDateTime(at).split('T')
  fireEvent.change(screen.getByLabelText('End date'), { target: { value: date } })
  fireEvent.change(screen.getByLabelText('End time (24-hour)'), { target: { value: time.slice(0, 5) } })
}

const endSession = () => screen.getByRole('button', { name: 'End session' })

test('a short session ends now without asking about the time', async () => {
  const user = userEvent.setup()
  const { calls } = openDialog(session(30, 5))
  assert.ok(screen.getByRole('dialog', { name: 'End this session?' }))
  assert.ok(screen.getByText(/saved in History\. You can resume the session later\./))
  assert.ok(!screen.queryByRole('radio'))
  await user.click(endSession())
  assert.deepEqual(calls, [undefined])
})

test('after two hours the dialog offers an earlier end, starting from the last activity', async () => {
  const user = userEvent.setup()
  const { calls, lastActivity } = openDialog(session(180, 150))
  assert.ok(screen.getByText(/It’s been 3h 00m since your first puff/))
  assert.equal(screen.getByRole<HTMLInputElement>('radio', { name: 'Just now' }).checked, true)
  assert.ok(!screen.queryByLabelText('End date'))

  await user.click(screen.getByRole('radio', { name: 'Earlier — adjust end time' }))
  const [date, time] = localDateTime(lastActivity).split('T')
  assert.equal(screen.getByLabelText<HTMLInputElement>('End date').value, date)
  assert.equal(screen.getByLabelText<HTMLInputElement>('End time (24-hour)').value, time.slice(0, 5))

  // Keeping the suggested minute must not cut off the seconds of the last entry.
  await user.click(endSession())
  assert.deepEqual(calls, [lastActivity])
})

test('an adjusted end must be a real time between the last activity and now', async () => {
  const user = userEvent.setup()
  const { calls, lastActivity } = openDialog(session(180, 150))
  await user.click(screen.getByRole('radio', { name: 'Earlier — adjust end time' }))

  fireEvent.change(screen.getByLabelText('End time (24-hour)'), { target: { value: '25:61' } })
  await user.click(endSession())
  assert.equal(screen.getByRole('alert').textContent, 'Choose a valid end date and time.')
  assert.equal(screen.getByLabelText('End time (24-hour)').getAttribute('aria-invalid'), 'true')

  enterEnd(lastActivity - minutes(10))
  assert.ok(!screen.queryByRole('alert'), 'editing clears the previous error')
  await user.click(endSession())
  assert.equal(screen.getByRole('alert').textContent, 'The end time must be at or after your last puff, mood or note.')

  enterEnd(Date.now() + minutes(30))
  await user.click(endSession())
  assert.equal(screen.getByRole('alert').textContent, 'The end time cannot be in the future.')
  assert.deepEqual(calls, [], 'nothing is saved while the time is invalid')

  const chosen = lastActivity + minutes(20)
  enterEnd(chosen)
  await user.click(endSession())
  assert.deepEqual(calls, [Math.floor(chosen / 60_000) * 60_000])
  assert.ok(!screen.queryByRole('alert'))
})

test('switching back to Just now ignores the adjusted time', async () => {
  const user = userEvent.setup()
  const { calls, lastActivity } = openDialog(session(180, 150))
  await user.click(screen.getByRole('radio', { name: 'Earlier — adjust end time' }))
  enterEnd(lastActivity - minutes(10))
  await user.click(screen.getByRole('radio', { name: 'Just now' }))
  await user.click(endSession())
  assert.deepEqual(calls, [undefined])
})

test('a failed save keeps the dialog open with the reason', async () => {
  const user = userEvent.setup()
  let outcome: 'refused' | 'thrown' = 'refused'
  openDialog(session(30, 5), () => {
    if (outcome === 'thrown') throw new Error('This session changed on another device.')
    return false
  })
  await user.click(endSession())
  assert.equal(
    screen.getByRole('alert').textContent,
    'The session could not be ended. Check your connection and try again.',
  )

  outcome = 'thrown'
  await user.click(endSession())
  assert.equal(screen.getByRole('alert').textContent, 'This session changed on another device.')
  assert.equal(endSession().textContent, 'End session')
})

test('Keep going and Escape leave the session running', async () => {
  const user = userEvent.setup()
  const { calls, closed } = openDialog(session(30, 5))
  await user.click(screen.getByRole('button', { name: 'Keep going' }))
  assert.equal(closed(), 1)
  // Browsers send `cancel` to a modal dialog when Escape is pressed.
  fireEvent(screen.getByRole('dialog', { name: 'End this session?' }), new Event('cancel', { cancelable: true }))
  assert.equal(closed(), 2)
  assert.deepEqual(calls, [])
})
