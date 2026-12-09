import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence, browserPopupRedirectResolver, browserSessionPersistence,
  indexedDBLocalPersistence, inMemoryPersistence, initializeAuth, setPersistence,
} from 'firebase/auth'
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check'

export const app = initializeApp(__FIREBASE_CONFIG__)
const siteKey = import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY?.trim()
if (siteKey) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(siteKey),
    isTokenAutoRefreshEnabled: true,
  })
}
export const auth = initializeAuth(app, {
  // Include legacy stores so the SDK can move existing logins out of them.
  persistence: [browserSessionPersistence, indexedDBLocalPersistence, browserLocalPersistence, inMemoryPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
})

// Only expose Auth after moving the previous build’s remembered login into
// tab storage. The SDK removes its own previous entry during setPersistence.
export async function useTabPersistence(client: typeof auth) {
  await client.authStateReady()
  try { await setPersistence(client, browserSessionPersistence) }
  catch { await setPersistence(client, inMemoryPersistence) }
}

export function syncError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? ''
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request')) return 'Google sign-in was cancelled.'
  if (code.includes('popup-blocked')) return 'Allow pop-ups for this site, then try Google sign-in again.'
  if (code.includes('unauthorized-domain')) return 'Sign-in is not enabled for this website yet. Add its domain in Firebase Authentication settings.'
  if (code.includes('operation-not-allowed')) return 'Google sign-in needs to be enabled in Firebase Authentication.'
  if (code.includes('permission-denied')) return 'You are signed in, but the server refused a sync request. Retry sync after the app’s database rules are updated. Any saved device copies are listed in Device recovery.'
  if (code.includes('unavailable') || code.includes('network-request-failed')) return 'A connection is needed for this action. Keep this tab open, reconnect and try again.'
  if (code.includes('resource-exhausted')) return 'Sync reached a usage limit. Keep this tab open and export an available backup in Settings before retrying.'
  return error instanceof Error ? error.message : 'Sync failed. Please try again.'
}
