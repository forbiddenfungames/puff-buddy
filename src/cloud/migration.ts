import type { SessionRepository } from './repository'
import { claimDeviceCopy, finishDeviceUpload, type DeviceCopy } from './deviceRecovery'

/** Called only from an explicit Settings action, never on sign-in or sync retry. */
export async function migrateDevice(repository: SessionRepository, userId: string, selected: DeviceCopy) {
  const migrate = async () => {
    const data = claimDeviceCopy(userId, selected)
    const result = await repository.importData(data, selected.kind !== 'backup')
    finishDeviceUpload(userId, selected.raw)
    const summary = `Added ${result.added} session${result.added === 1 ? '' : 's'} to your account.`
    return summary + (result.closedActive ? ' The session in progress was filed in History.' : '')
  }
  return navigator.locks ? navigator.locks.request('puff-tracker-migration', migrate) : migrate()
}
