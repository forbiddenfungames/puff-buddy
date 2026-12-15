import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  initializeAuth,
  setPersistence,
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
export async function applyTabPersistence(client: typeof auth) {
  await client.authStateReady()
  try {
    await setPersistence(client, browserSessionPersistence)
  } catch {
    await setPersistence(client, inMemoryPersistence)
  }
}

export { syncError } from './syncError'
