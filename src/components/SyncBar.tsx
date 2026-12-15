import type { AuthState } from '../cloud/useAuth'
import type { CloudState } from '../cloud/useCloudStore'

export function SyncBar({
  auth,
  cloud,
  saveError,
  onBackup,
  onOriginal,
}: {
  auth: AuthState
  cloud?: CloudState
  saveError?: string
  onBackup?: () => void
  onOriginal?: () => void
}) {
  const status = saveError
    ? 'Storage needs attention'
    : !cloud
      ? 'Device only'
      : cloud.busy
        ? 'Saving session…'
        : cloud.error
          ? 'Sync needs attention'
          : cloud.pending
            ? 'Pending sync'
            : cloud.incomplete
              ? 'Reconnect to load session details'
              : !cloud.ready
                ? 'Loading your sessions…'
                : cloud.cached
                  ? 'Offline · showing cached data'
                  : null
  if (!status && !auth.error && !cloud?.notice && !cloud?.damaged) return null
  return (
    <section className="sync-panel" aria-label="Sync status">
      {status && (
        <div className="sync-identity">
          <span className="sync-status" role="status">
            {status}
          </span>
          {!auth.user && <span className="sync-account">No account required</span>}
        </div>
      )}
      {saveError && (
        <div className="sync-error" role="alert">
          <p>{saveError}</p>
          <div className="data-actions">
            {onOriginal && (
              <button className="sync-button" type="button" onClick={onOriginal}>
                Download original
              </button>
            )}
            {onBackup && (
              <button className="sync-button" type="button" onClick={onBackup}>
                Download backup
              </button>
            )}
          </div>
        </div>
      )}
      {cloud?.pending && (
        <p className="sync-copy">
          {cloud.offlinePending
            ? 'Session saved on this device. It will sync when you’re back online with the app open.'
            : 'Keep this tab open while changes are pending so they can be saved.'}
        </p>
      )}
      {cloud?.notice && (
        <p className="sync-copy" role="status">
          {cloud.notice}
        </p>
      )}
      {cloud?.damaged && (
        <p className="sync-copy" role="status">
          {cloud.damaged}
        </p>
      )}
      {(auth.error || cloud?.error) && (
        <div className="sync-error" role="alert">
          <p>{auth.error || cloud?.error}</p>
          {cloud?.error && (
            <button
              className="sync-button"
              type="button"
              disabled={cloud.busy || (cloud.pending && !cloud.offlinePending && !cloud.loadFailed)}
              onClick={cloud.retry}
            >
              Retry sync
            </button>
          )}
        </div>
      )}
    </section>
  )
}
