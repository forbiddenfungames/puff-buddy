export function syncError(error: unknown): string {
  if (error instanceof Error && error.name === 'OperationError')
    return 'Could not verify the encrypted note. Unlock the journal with your notes password and try again.'
  const value = (error as { code?: unknown })?.code
  const code = typeof value === 'string' ? value : ''
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request'))
    return 'Google sign-in was cancelled.'
  if (code.includes('popup-blocked')) return 'Allow pop-ups for this site, then try Google sign-in again.'
  if (code.includes('unauthorized-domain'))
    return 'Sign-in is not enabled for this website yet. Add its domain in Firebase Authentication settings.'
  if (code.includes('operation-not-allowed')) return 'Google sign-in needs to be enabled in Firebase Authentication.'
  if (code.includes('permission-denied'))
    return 'You are signed in, but the server refused a sync request. Retry sync after the app’s database rules are updated. Any saved device copies are listed in Device recovery.'
  if (code.includes('unavailable') || code.includes('network-request-failed'))
    return 'A connection is needed for this action. Keep this tab open, reconnect and try again.'
  if (code.includes('resource-exhausted'))
    return 'Sync reached a usage limit. Keep this tab open and export an available backup in Settings before retrying.'
  return error instanceof Error ? error.message : 'Sync failed. Please try again.'
}
