import { loadStore } from '../useStore'
import { SessionRepository } from './repository'

const KEY = 'puff-tracker.v1'
const CLAIM = KEY + '.owner'

/** Only clear guest storage after a durable cloud copy and local recovery copy exist. */
export async function migrateDevice(repository: SessionRepository, userId: string) {
  const migrate = async () => {
    const owner = localStorage.getItem(CLAIM)
    if (owner && owner !== userId) return ''
    const store = loadStore()
    if (!store.active && !store.sessions.length) return ''
    const original = localStorage.getItem(KEY)
    localStorage.setItem(CLAIM, userId)
    const result = await repository.importData(store, true)
    if (localStorage.getItem(KEY) !== original) throw new Error('Device data changed during import. Close other Puff Tracker tabs and retry sync. Your device copy has been kept.')
    localStorage.setItem(`${KEY}.backup.${userId}`, JSON.stringify(store))
    localStorage.removeItem(KEY)
    localStorage.removeItem(CLAIM)
    return result.closedActive
      ? 'Device history imported. Your account already had an active session, so the device session was saved in History.'
      : 'Device history and session are now saved to your account.'
  }
  // Avoid two browser tabs importing/clearing the same guest copy simultaneously.
  return navigator.locks ? navigator.locks.request('puff-tracker-migration', migrate) : migrate()
}
