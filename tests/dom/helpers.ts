import './register'
/*
 * Compare page elements with assert.ok(a === b) or assert.ok(!element), never
 * with assert.equal: to describe a failure it prints the element's entire
 * window, which stalls the run instead of reporting the test.
 */
import { cleanup, waitFor } from '@testing-library/react'
import type { AuthState } from '../../src/cloud/useAuth'

/** A signed-out visitor. */
export const guestAuth: AuthState = {
  user: null,
  loading: false,
  busy: false,
  error: '',
  signedOut: false,
  dismissSignedOut: () => {},
  login: async () => {},
  confirmAccount: async () => {},
  logout: async () => {},
  forgetDevice: async () => {},
  deleteAccount: async () => {},
}

/** Unmounts every rendered tree and returns the browser to a first visit. */
export function resetBrowser() {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  history.replaceState(null, '', '/')
}

/**
 * Waits for a condition. Polling assert.ok instead is slow enough to time out:
 * without a message, every failure re-reads the test's source to describe it.
 */
export const until = (condition: () => unknown, description = 'The expected state') =>
  waitFor(() => {
    if (!condition()) throw new Error(description + ' did not arrive.')
  })
