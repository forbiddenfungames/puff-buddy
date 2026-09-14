import { DeviceRecovery } from '../components/DeviceRecovery'
import { Tracker } from '../App'
import { SyncBar } from '../components/SyncBar'
import type { AuthState } from './useAuth'
import { useCloudStore } from './useCloudStore'

export default function AccountTracker({ auth }: { auth: AuthState }) {
  const cloud = useCloudStore(auth.user!.uid)
  return <Tracker store={cloud.store} actions={cloud.actions} synced recovery={<DeviceRecovery userId={auth.user!.uid} cloud={cloud} />} sync={<SyncBar auth={auth} cloud={cloud} />} busy={cloud.busy || !cloud.ready || auth.busy} />
}
