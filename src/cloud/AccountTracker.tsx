import type { ReactNode } from 'react'
import { AccountEncryption } from './AccountEncryption'
import type { NoteKey } from './noteCrypto'
import { DeviceRecovery } from '../components/DeviceRecovery'
import { Tracker } from '../Tracker'
import { SyncBar } from '../components/SyncBar'
import type { AuthState } from './useAuth'
import { useCloudStore } from './useCloudStore'
import { useNavigation } from '../useNavigation'

export default function AccountTracker({ auth }: { auth: AuthState }) {
  return (
    <AccountEncryption auth={auth}>
      {(key, encryption) => (
        <AccountJournal key={key?.keyId ?? 'unencrypted'} auth={auth} noteKey={key} encryption={encryption} />
      )}
    </AccountEncryption>
  )
}

function AccountJournal({
  auth,
  noteKey,
  encryption,
}: {
  auth: AuthState
  noteKey?: NoteKey
  encryption: (busy: boolean) => ReactNode
}) {
  const userId = auth.user!.uid
  const navigation = useNavigation()
  const cloud = useCloudStore(userId, navigation.view, noteKey)
  const loading = !cloud.ready || (cloud.historyRequested && !cloud.historyLoaded)
  const dataState =
    cloud.loadFailed || cloud.incomplete ? 'cached' : loading ? 'loading' : cloud.cached ? 'cached' : undefined
  return (
    <Tracker
      store={cloud.store}
      actions={cloud.actions}
      userId={userId}
      navigation={navigation}
      historyLoaded={cloud.historyLoaded}
      dataState={dataState}
      requestJournal={cloud.requestJournal}
      historyRequested={cloud.historyRequested}
      historyPage={cloud.historyPage}
      watchSession={cloud.watchSession}
      loadStrainHistory={cloud.historyLoaded ? undefined : cloud.loadStrainHistory}
      saveState={cloud.error ? 'failed' : cloud.pending ? 'pending' : undefined}
      recovery={<DeviceRecovery userId={userId} email={auth.user!.email} cloud={cloud} />}
      sync={<SyncBar auth={auth} cloud={cloud} />}
      account={{ auth, cloud }}
      privacy={{
        encryption: encryption((!noteKey && !cloud.ready) || cloud.pending || cloud.busy || auth.busy),
        account: {
          email: auth.user!.email ?? userId,
          pending: cloud.pending || cloud.busy || auth.busy,
          forget: auth.forgetDevice,
          erase: () => auth.deleteAccount(cloud.eraseAccountData),
        },
      }}
      busy={cloud.busy || !cloud.ready || auth.busy}
    />
  )
}
