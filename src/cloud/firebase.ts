import { initializeApp } from 'firebase/app'
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  indexedDBLocalPersistence,
  inMemoryPersistence,
  initializeAuth,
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
  // Stay signed in until the user signs out, in every tab of this browser. The
  // SDK uses the first store that works here. An earlier version kept logins in
  // tab storage, which still has to be listed so those tabs stay signed in.
  persistence: [indexedDBLocalPersistence, browserLocalPersistence, browserSessionPersistence, inMemoryPersistence],
  popupRedirectResolver: browserPopupRedirectResolver,
})

export { syncError } from './syncError'
