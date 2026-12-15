/**
 * Remembers that this browser was signed in, without saying to which account.
 * Signing out on purpose forgets it, so finding it without a login means the
 * login ended some other way and new sessions would stay on this device.
 */
const KEY = 'puff-buddy.signed-in.v1'

export function setSignInExpected(expected: boolean) {
  try {
    if (expected) localStorage.setItem(KEY, '1')
    else localStorage.removeItem(KEY)
  } catch {
    /* Without browser storage there is no login to remember either. */
  }
}

export function isSignInExpected(): boolean {
  try {
    return localStorage.getItem(KEY) !== null
  } catch {
    return false
  }
}
