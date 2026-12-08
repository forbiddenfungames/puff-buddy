import { DeviceRecovery } from '../components/DeviceRecovery'
import { Tracker } from '../App'
import { SyncBar } from '../components/SyncBar'
import type { AuthState } from './useAuth'
import { trustedDevice } from './accountPrivacy'
import { useCloudStore } from './useCloudStore'

export default function AccountTracker({ auth }: { auth: AuthState }) {
  const userId = auth.user!.uid
  const cloud = useCloudStore(userId)
  return <Tracker store={cloud.store} actions={cloud.actions} userId={userId}
    saveState={cloud.error ? 'failed' : cloud.pending ? 'pending' : undefined}
    recovery={<DeviceRecovery userId={userId} email={auth.user!.email} cloud={cloud} />}
    sync={<SyncBar auth={auth} cloud={cloud} />}
    privacy={{ account: {
      email: auth.user!.email ?? userId, trusted: trustedDevice(userId), pending: cloud.pending || cloud.busy || auth.busy,
      forget: auth.forgetDevice, erase: () => auth.deleteAccount(cloud.eraseAccountData),
    } }}
    busy={cloud.busy || !cloud.ready || auth.busy} />
}
