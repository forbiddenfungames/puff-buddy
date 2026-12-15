import { lazy, Suspense, useState } from 'react'
import { useAuth } from './cloud/useAuth'
import { DeviceTracker } from './DeviceTracker'

const AccountTracker = lazy(() => import('./cloud/AccountTracker'))

export default function App() {
  const auth = useAuth()
  const [unsavedGuest, setUnsavedGuest] = useState(false)
  const showGuest = !auth.loading && !auth.user
  return (
    <>
      {(showGuest || unsavedGuest) && (
        <DeviceTracker auth={auth} visible={showGuest} onUnsavedChange={setUnsavedGuest} />
      )}
      {auth.loading ? (
        <div className="app">
          <p className="sync-copy" role="status">
            Loading your account…
          </p>
        </div>
      ) : (
        auth.user && (
          <Suspense
            fallback={
              <div className="app">
                <p role="status">Loading your sessions…</p>
              </div>
            }
          >
            <AccountTracker key={auth.user.uid} auth={auth} />
          </Suspense>
        )
      )}
    </>
  )
}
