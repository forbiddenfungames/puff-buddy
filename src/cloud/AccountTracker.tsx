import { DeviceRecovery } from '../components/DeviceRecovery'
import { Tracker } from '../App'
import { SyncBar } from '../components/SyncBar'
import type { AuthState } from './useAuth'
import { useCloudStore } from './useCloudStore'

export default function AccountTracker({ auth }: { auth: AuthState }) {
  const userId = auth.user!.uid
  const cloud = useCloudStore(userId)
  return <Tracker store={cloud.store} actions={cloud.actions} userId={userId} recovery={<DeviceRecovery userId={userId} cloud={cloud} />} sync={<SyncBar auth={auth} cloud={cloud} />} busy={cloud.busy || !cloud.ready || auth.busy} />
}
