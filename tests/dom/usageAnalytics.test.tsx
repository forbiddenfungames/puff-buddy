import './register'
import { guestAuth, resetBrowser } from './helpers'
import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { UsageConsent } from '../../src/analytics'

/** Google Analytics and the daily counter as in the production build, without their network calls. */
const google = { consent: 'undecided' as UsageConsent, listeners: new Set<() => void>() }
const counts = { enabled: true, listeners: new Set<() => void>() }
const subscribe = (listeners: Set<() => void>) => (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const source = (path: string) => new URL('../../src/' + path, import.meta.url).href
mock.module(source('analytics.ts'), {
  namedExports: {
    analyticsAvailable: () => true,
    getUsageConsent: () => google.consent,
    setUsageConsent: (value: UsageConsent) => {
      google.consent = value
      google.listeners.forEach(listener => listener())
    },
    subscribeUsageConsent: subscribe(google.listeners),
    trackScreen: () => {},
    trackUsage: () => {},
  },
})
mock.module(source('aggregateCounts.ts'), {
  namedExports: {
    aggregateAvailable: () => true,
    aggregateBlockedByPrivacySignal: () => false,
    getAggregateEnabled: () => counts.enabled,
    setAggregateEnabled: (enabled: boolean) => {
      counts.enabled = enabled
      counts.listeners.forEach(listener => listener())
      return true
    },
    subscribeAggregate: subscribe(counts.listeners),
  },
})
const { DeviceTracker } = await import('../../src/DeviceTracker')

afterEach(() => {
  resetBrowser()
  google.consent = 'undecided'
  counts.enabled = true
})

const open = (hash = '') => {
  history.replaceState(null, '', '/' + hash)
  return render(<DeviceTracker auth={guestAuth} visible onUnsavedChange={() => {}} />)
}
const googleSwitch = () => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Share usage with Google Analytics' })

test('nobody is asked about Google Analytics, and it stays off until turned on in Settings', async () => {
  const user = userEvent.setup()
  const first = open()
  assert.ok(!screen.queryByText(/Google Analytics/))
  assert.ok(!screen.queryByRole('button', { name: 'Allow analytics' }))
  assert.equal(google.consent, 'undecided')
  first.unmount()

  open('#/settings')
  assert.equal(googleSwitch().checked, false)
  assert.ok(screen.getByText(/Off unless you turn it on/))
  await user.click(googleSwitch())
  assert.equal(google.consent, 'allowed')
  await user.click(googleSwitch())
  assert.equal(google.consent, 'declined')
  assert.equal(counts.enabled, true, 'the daily counts are a separate choice')
})

test('people who allowed Google Analytics before keep it on', () => {
  google.consent = 'allowed'
  open('#/settings')
  assert.equal(googleSwitch().checked, true)
})

test('the daily counts are announced once and can be turned off there', async () => {
  const user = userEvent.setup()
  const first = open()
  assert.ok(screen.getByRole('heading', { name: 'Daily feature counts' }))
  await user.click(screen.getByRole('button', { name: 'Got it' }))
  assert.ok(!screen.queryByRole('heading', { name: 'Daily feature counts' }))
  first.unmount()
  const second = open()
  assert.ok(!screen.queryByRole('heading', { name: 'Daily feature counts' }))
  second.unmount()

  localStorage.clear()
  open()
  await user.click(screen.getByRole('button', { name: 'Turn off aggregate counts' }))
  assert.equal(counts.enabled, false)
  assert.ok(!screen.queryByRole('heading', { name: 'Daily feature counts' }))
})
