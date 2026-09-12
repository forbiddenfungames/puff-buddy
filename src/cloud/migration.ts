import type { SessionRepository } from './repository'
import { DEVICE_OWNER, pendingDeviceCopy, preserveDeviceCopy } from './deviceRecovery'

/** Only clear guest storage after a durable cloud copy and local recovery copy exist. */
export async function migrateDevice(repository: SessionRepository, userId: string) {
  const migrate = async () => {
    const device = pendingDeviceCopy(userId)
    if (!device) return ''
    const store = device.data
    if (store && !store.active && !store.sessions.length) return ''
    localStorage.setItem(DEVICE_OWNER, userId)
    // Back up before the first network write, including on failed imports.
    preserveDeviceCopy(userId, device.raw)
    if (!store) throw new Error('The device copy could not be imported. It has been kept; download it from Device recovery below.')
    const result = await repository.importData(store, true)
    if (localStorage.getItem(device.key) !== device.raw) throw new Error('Device data changed during import. Close other Puff Tracker tabs and retry sync. Your device copy has been kept.')
    localStorage.removeItem(device.key)
    localStorage.removeItem(DEVICE_OWNER)
    return result.closedActive
      ? 'Device history imported. Your account already had an active session, so the device session was saved in History.'
      : 'Device history and session are now saved to your account.'
  }
  // Avoid two browser tabs importing/clearing the same guest copy simultaneously.
  return navigator.locks ? navigator.locks.request('puff-tracker-migration', migrate) : migrate()
}
