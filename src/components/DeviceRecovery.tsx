import { dateStamp, downloadFile } from '../dataio'
import { deviceCopies } from '../cloud/deviceRecovery'
import type { CloudState } from '../cloud/useCloudStore'

export function DeviceRecovery({ userId, cloud }: { userId: string; cloud: CloudState }) {
  let copies
  try { copies = deviceCopies(userId) }
  catch { return <p className="sync-error">This browser’s device copies could not be read. Keep its site data intact and try again.</p> }
  if (!copies.length) return null
  const pending = copies.some(c => c.kind === 'pending')
  return <details className="device-recovery" open={pending || undefined}>
    <summary>Device recovery{pending ? ' · history waiting to upload' : ' · saved backups'}</summary>
    {pending && <p className="sync-copy" role="status">The device sessions listed here are still saved in this browser. They may be missing from account History until their upload finishes.</p>}
    {copies.map((copy, index) => {
      const sessions = copy.data ? [...copy.data.sessions, ...(copy.data.active ? [copy.data.active] : [])] : []
      return <div className="recovery-copy" key={copy.key}>
        <p><strong>{copy.kind === 'pending' ? 'Waiting to upload' : `Saved device backup ${index + 1}`}</strong>{copy.data && ` · ${sessions.length} session${sessions.length === 1 ? '' : 's'}`}</p>
        {copy.data ? <ul>{sessions.map(s => <li key={s.id}>{s.date} · {s.strain.name} · {s.puffs.length} puff{s.puffs.length === 1 ? '' : 's'}{copy.data?.active?.id === s.id ? ' · was active' : ''}</li>)}</ul>
          : <p className="sync-copy">This copy needs repair. Download the original data to keep it for recovery.</p>}
        <div className="recovery-actions">
          <button type="button" className="sync-button" onClick={() => downloadFile(`puff-tracker-device-${dateStamp()}-${index + 1}.json`, copy.raw, 'application/json')}>Download device copy</button>
          {copy.kind === 'pending' ? <button type="button" className="sync-button" disabled={cloud.busy || cloud.pending || !copy.data} onClick={cloud.retry}>Retry device upload</button>
            : <button type="button" className="sync-button" disabled={cloud.busy || cloud.pending || !cloud.ready || !copy.data} onClick={() => void cloud.restoreDeviceCopy(copy.key)}>Restore missing sessions</button>}
        </div>
      </div>
    })}
    <p className="sync-copy">Recovery keeps your backup. Existing account sessions and intentional deletions are preserved.</p>
  </details>
}
