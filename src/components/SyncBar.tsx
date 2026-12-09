import { useState } from 'react'
import type { AuthState } from '../cloud/useAuth'
import type { CloudState } from '../cloud/useCloudStore'

export function SyncBar({ auth, cloud, saveError, unsaved = !!saveError, onBackup, onOriginal }: {
  auth: AuthState
  cloud?: CloudState
  saveError?: string
  unsaved?: boolean
  onBackup?: () => void
  onOriginal?: () => void
}) {
  const [trusted, setTrusted] = useState(false)
  const status = saveError ? 'Storage needs attention' : !cloud ? 'Device only'
    : cloud.busy ? 'Saving session…'
    : cloud.error ? 'Sync needs attention'
    : cloud.pending ? 'Pending sync'
    : cloud.incomplete ? 'Reconnect to load session details'
    : !cloud.ready ? 'Loading your sessions…'
    : cloud.cached ? 'Offline · showing cached data'
    : 'Synced'
  return (
    <section className="sync-panel" aria-label="Account and sync">
      <div className="sync-row">
        <div className="sync-identity">
          <span className={'sync-status' + (cloud && !cloud.error && !cloud.cached && !cloud.pending ? ' is-synced' : '')} role="status">{status}</span>
          <span className="sync-account">{auth.user ? 'Signed in' : 'No account required'}</span>
        </div>
        {auth.user ? (
          <button type="button" className="sync-button" disabled={auth.busy || cloud?.busy || cloud?.pending || (!cloud?.ready && !cloud?.error)} onClick={() => void auth.logout()}>Sign out</button>
        ) : auth.configured ? (
          <button type="button" className="sync-button" disabled={auth.busy || unsaved} onClick={() => void auth.login(trusted)}>{auth.busy ? 'Signing in…' : 'Sign in with Google'}</button>
        ) : null}
      </div>
      {!auth.user && auth.configured && (
        <label className="trust-choice">
          <input type="checkbox" checked={trusted} disabled={auth.busy} onChange={event => setTrusted(event.target.checked)} />
          Keep an offline copy on this trusted device
        </label>
      )}
      {!auth.user && <p className="sync-copy">
        {!saveError && (auth.configured
          ? 'Guest sessions stay in this browser. Sign in to sync new sessions with Google Firebase. You can choose to upload guest history in Settings.'
          : 'Sessions stay in this browser. Export a backup in Settings before clearing site data.')}
        {' '}<a className="policy-link" href="./privacy.html" target="_blank" rel="noopener noreferrer" title="Opens in a new tab">Privacy Policy</a>
      </p>}
      {saveError && <div className="sync-error" role="alert">
        <p>{saveError}</p>
        <div className="data-actions">
          {onOriginal && <button className="sync-button" type="button" onClick={onOriginal}>Download original</button>}
          {onBackup && <button className="sync-button" type="button" onClick={onBackup}>Download backup</button>}
        </div>
      </div>}
      {cloud?.pending && <p className="sync-copy">Keep this tab open until “Synced”. Closing it now may lose unsaved changes.</p>}
      {cloud?.notice && <p className="sync-copy" role="status">{cloud.notice}</p>}
      {(auth.error || cloud?.error) && <div className="sync-error" role="alert">
        <p>{auth.error || cloud?.error}</p>
        {cloud?.error && <button className="sync-button" type="button" disabled={cloud.busy || (cloud.pending && !cloud.loadFailed)} onClick={cloud.retry}>Retry sync</button>}
      </div>}
    </section>
  )
}
