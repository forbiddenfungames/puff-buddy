import { useEffect, useState } from 'react'
import { dateStamp, downloadFile, exportJSON } from './dataio'
import { useStore } from './useStore'
import type { AuthState } from './cloud/useAuth'
import { SyncBar } from './components/SyncBar'
import { Tracker, type TrackerProps } from './Tracker'
import { useNavigation } from './useNavigation'

/** The signed-out journal, kept in this browser. */
export function DeviceTracker({
  auth,
  visible,
  onUnsavedChange,
}: {
  auth: AuthState
  visible: boolean
  onUnsavedChange: (unsaved: boolean) => void
}) {
  const { store, actions, saveError, unsaved, eraseGuest, journalKey, unreadable } = useStore()
  // Keep failed guest writes in this tab through sign-in. Clean journals
  // remount from storage after sign-out, including any guest-history upload.
  useEffect(() => onUnsavedChange(unsaved), [unsaved, onUnsavedChange])
  const [guestCleared, setGuestCleared] = useState(false)
  useEffect(() => {
    if (!visible) setGuestCleared(false)
  }, [visible])
  if (!visible) return null
  const clearGuest = () => {
    eraseGuest()
    setGuestCleared(true)
  }
  const backup = (name: string, raw: string) =>
    downloadFile(`puff-buddy-${name}-${dateStamp()}.json`, raw, 'application/json')
  return (
    <DeviceJournal
      key={journalKey}
      store={store}
      actions={actions}
      busy={auth.busy}
      privacy={{ clearGuest, guestCleared }}
      setGuestCleared={setGuestCleared}
      saveState={saveError ? 'failed' : undefined}
      account={{ auth, unsaved }}
      sync={
        <SyncBar
          auth={auth}
          saveError={saveError}
          onBackup={() => backup('backup', exportJSON(store))}
          onOriginal={unreadable !== null ? () => backup('original', unreadable) : undefined}
        />
      }
    />
  )
}

function DeviceJournal({ setGuestCleared, ...props }: TrackerProps & { setGuestCleared: (cleared: boolean) => void }) {
  const navigation = useNavigation()
  const inSettings = navigation.view.name === 'settings'
  useEffect(() => {
    if (!inSettings) setGuestCleared(false)
  }, [inSettings, setGuestCleared])
  return <Tracker {...props} navigation={navigation} />
}
