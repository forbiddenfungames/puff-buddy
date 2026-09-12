import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'
import { projectConfig } from './project'

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || projectConfig.apiKey,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || projectConfig.authDomain,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || projectConfig.projectId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || projectConfig.appId,
}

export const firebaseConfigured = import.meta.env.VITE_FIREBASE_DISABLED !== 'true' && Object.values(config).every(Boolean)
export const app = firebaseConfigured ? initializeApp(config) : null
export const auth = app ? getAuth(app) : null

export function syncError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? ''
  if (code.includes('popup-closed-by-user') || code.includes('cancelled-popup-request')) return 'Sign-in was cancelled. Your data is still on this device.'
  if (code.includes('popup-blocked')) return 'Allow pop-ups for this site, then try Google sign-in again.'
  if (code.includes('unauthorized-domain')) return 'Sign-in is not enabled for this website yet. Add its domain in Firebase Authentication settings.'
  if (code.includes('operation-not-allowed')) return 'Google sign-in needs to be enabled in Firebase Authentication.'
  if (code.includes('permission-denied')) return 'You are signed in, but the server refused a sync request. Retry sync after the app’s database rules are updated. Any saved device copies are listed in Device recovery.'
  if (code.includes('unavailable') || code.includes('network-request-failed')) return 'A connection is needed for this action. Your saved data is still available; reconnect and try again.'
  if (code.includes('resource-exhausted')) return 'The daily sync limit was reached. Your local data is still available. Try again when the limit resets.'
  return error instanceof Error ? error.message : 'Sync failed. Please try again.'
}
