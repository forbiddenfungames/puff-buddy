import { dateStamp, downloadFile } from '../dataio'
import { deviceCopies } from '../cloud/deviceRecovery'
import type { CloudState } from '../cloud/useCloudStore'

export function DeviceRecovery({ userId, email, cloud }: { userId: string; email: string | null; cloud: CloudState }) {
  let copies
  try {
    copies = deviceCopies(userId)
  } catch {
    return (
      <p className="sync-error">
        This browser’s device copies could not be read. Keep its site data intact and try again.
      </p>
    )
  }
  if (!copies.length) return null
  const destination = email || `account ${userId}`
  const disabled = cloud.busy || cloud.pending || !cloud.ready
  return (
    <>
      {copies.map((copy, index) => {
        const sessions = copy.data ? [...copy.data.sessions, ...(copy.data.active ? [copy.data.active] : [])] : []
        const count = `${sessions.length} session${sessions.length === 1 ? '' : 's'}`
        if (copy.kind === 'guest') {
          return (
            <details className="device-recovery" key={copy.key} open>
              <summary>Guest history · on this device only</summary>
              {copy.data ? (
                <>
                  <p className="sync-copy">
                    This browser has {count} saved while signed out
                    {copy.data.active ? ', including one in progress' : ''}. Only upload if these sessions are yours.
                  </p>
                  <p className="sync-copy">
                    Upload all of these sessions, including strains, moods and notes, to <strong>{destination}</strong>.
                    They will move out of guest history. A failed upload stays on this device for that account to retry.
                  </p>
                  <div className="recovery-actions">
                    <button
                      type="button"
                      className="sync-button"
                      onClick={e => {
                        e.currentTarget.closest('details')!.open = false
                      }}
                    >
                      Keep on this device
                    </button>
                    <button
                      type="button"
                      className="sync-button"
                      disabled={disabled}
                      onClick={() => void cloud.uploadDeviceCopy(copy)}
                    >
                      Upload guest history
                    </button>
                  </div>
                </>
              ) : (
                <p className="sync-copy">
                  The guest history could not be read. Keep this browser’s site data intact for recovery.
                </p>
              )}
            </details>
          )
        }
        const pending = copy.kind === 'pending'
        return (
          <details className="device-recovery" key={copy.key} open={pending || undefined}>
            <summary>Device recovery · {pending ? 'unfinished upload' : 'saved backup'}</summary>
            <div className="recovery-copy">
              {copy.data ? (
                <>
                  <p className="sync-copy">
                    Merge {count}, including moods and notes, into <strong>{destination}</strong>. The device copy is
                    removed after a successful upload.
                  </p>
                  <ul>
                    {sessions.map(s => (
                      <li key={s.id}>
                        {s.date} · {s.strain.name} · {s.puffs.length} puff{s.puffs.length === 1 ? '' : 's'}
                        {copy.data?.active?.id === s.id ? ' · was active' : ''}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="sync-copy">This copy needs repair. Download the original data to keep it for recovery.</p>
              )}
              <div className="recovery-actions">
                <button
                  type="button"
                  className="sync-button"
                  onClick={() =>
                    downloadFile(`puff-buddy-device-${dateStamp()}-${index + 1}.json`, copy.raw, 'application/json')
                  }
                >
                  Download device copy
                </button>
                {copy.data && (
                  <button
                    type="button"
                    className="sync-button"
                    disabled={disabled}
                    onClick={() => void cloud.uploadDeviceCopy(copy)}
                  >
                    {pending ? 'Retry device upload' : 'Restore missing sessions'}
                  </button>
                )}
              </div>
            </div>
          </details>
        )
      })}
    </>
  )
}
