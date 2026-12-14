import './register'
import { cleanup } from '@testing-library/react'
import type { AuthState } from '../../src/cloud/useAuth'

/** A signed-out visitor. */
export const guestAuth: AuthState = {
  user: null, loading: false, busy: false, error: '',
  login: async () => {}, confirmAccount: async () => {}, logout: async () => {},
  forgetDevice: async () => {}, deleteAccount: async () => {},
}

/** Unmounts every rendered tree and returns the browser to a first visit. */
export function resetBrowser() {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  history.replaceState(null, '', '/')
}
