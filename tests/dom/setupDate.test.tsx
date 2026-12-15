import './register'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, mock, test } from 'node:test'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { SetupScreen } from '../../src/screens/SetupScreen'
import { resetBrowser } from './helpers'

beforeEach(() => mock.timers.enable({ apis: ['Date', 'setInterval'], now: new Date(2026, 8, 1, 23, 58) }))
afterEach(() => {
  resetBrowser()
  mock.timers.reset()
})

const openSetup = () => render(<SetupScreen onStart={() => {}} sessions={[]} />)
const date = () => screen.getByLabelText<HTMLInputElement>('Date')
const pass = (minutes: number) => act(() => mock.timers.tick(minutes * 60_000))

test('the New session date moves on when midnight passes', () => {
  openSetup()
  assert.equal(date().value, '2026-09-01')
  pass(1)
  assert.equal(date().value, '2026-09-01')
  pass(2)
  assert.equal(date().value, '2026-09-02')
})

test('returning to the app on a later day updates the date at once', () => {
  openSetup()
  mock.timers.setTime(new Date(2026, 8, 4, 9, 0).getTime())
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.equal(date().value, '2026-09-04')
})

test('a date the user picked or cleared is never replaced', () => {
  openSetup()
  fireEvent.change(date(), { target: { value: '2026-08-30' } })
  pass(5)
  assert.equal(date().value, '2026-08-30')
  fireEvent.change(date(), { target: { value: '' } })
  pass(5)
  assert.equal(date().value, '')
})
