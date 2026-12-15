import type { AuthState } from '../cloud/useAuth'
import { GoogleSignInButton } from './GoogleSignInButton'

/** Shown before a new session when a login ended without the user signing out. */
export function SignedOutNotice({ auth }: { auth: AuthState }) {
  if (!auth.signedOut) return null
  return (
    <section className="signed-out-notice" aria-labelledby="signed-out-title">
      <h2 className="block-title" id="signed-out-title">
        You’re signed out
      </h2>
      <p className="data-copy">
        New sessions stay on this device until you sign in and upload them from Settings. Sessions already in your
        account aren’t affected.
      </p>
      <div className="data-actions">
        <GoogleSignInButton busy={auth.busy} onClick={() => void auth.login()} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={auth.dismissSignedOut}>
          Continue as guest
        </button>
      </div>
    </section>
  )
}
