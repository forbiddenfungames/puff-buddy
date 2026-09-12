import type { AuthState } from '../cloud/useAuth'
import type { CloudState } from '../cloud/useCloudStore'
import { DeviceRecovery } from './DeviceRecovery'

export function SyncBar({ auth, cloud }: { auth: AuthState; cloud?: CloudState }) {
  const status = !cloud ? 'Device only'
    : cloud.busy ? 'Saving session…'
    : cloud.error ? 'Sync needs attention'
    : cloud.pending ? 'Pending sync'
    : !cloud.ready ? 'Loading your sessions…'
    : cloud.cached ? 'Offline · saved on this device'
    : 'Synced'
  return (
    <section className="sync-panel" aria-label="Account and sync">
      <div className="sync-row">
        <div className="sync-identity">
          <span className={'sync-status' + (cloud && !cloud.error && !cloud.cached && !cloud.pending ? ' is-synced' : '')} role="status">{status}</span>
          <span className="sync-account">{auth.user?.email ?? 'Keep your history with you'}</span>
        </div>
        {auth.user ? (
          <button type="button" className="sync-button" disabled={auth.busy || cloud?.busy || cloud?.pending || (!cloud?.ready && !cloud?.error)} onClick={() => void auth.logout()}>Sign out</button>
        ) : auth.configured ? (
          <button type="button" className="sync-button" disabled={auth.busy} onClick={() => void auth.login()}>{auth.busy ? 'Signing in…' : 'Sign in with Google'}</button>
        ) : null}
      </div>
      {!auth.user && <p className="sync-copy">{auth.configured
        ? 'Sign in to sync this device’s history and active session with your other devices. Your data stays private to your account.'
        : 'Your sessions are saved in this browser. Cloud sync is not enabled for this app yet.'}</p>}
      {cloud?.pending && <p className="sync-copy">Changes will upload when connected. Wait for “Synced” before switching devices or signing out.</p>}
      {cloud?.notice && <p className="sync-copy" role="status">{cloud.notice}</p>}
      {(auth.error || cloud?.error) && <div className="sync-error" role="alert">
        <p>{auth.error || cloud?.error}</p>
        {cloud?.error && <button className="sync-button" type="button" disabled={cloud.busy || cloud.pending} onClick={cloud.retry}>Retry sync</button>}
      </div>}
      {auth.user && cloud && <DeviceRecovery userId={auth.user.uid} cloud={cloud} />}
    </section>
  )
}
