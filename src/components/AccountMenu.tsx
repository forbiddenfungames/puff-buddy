import { useEffect, useId, useRef, useState } from 'react'
import type { AuthState } from '../cloud/useAuth'
import type { CloudState } from '../cloud/useCloudStore'
import { GoogleSignInButton } from './GoogleSignInButton'

export function AccountMenu({
  auth,
  cloud,
  unsaved = false,
  onSettings,
  settingsActive,
}: {
  auth: AuthState
  cloud?: CloudState
  unsaved?: boolean
  onSettings: () => void
  settingsActive?: boolean
}) {
  const disclosure = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const panelId = useId()
  const [open, setOpen] = useState(false)
  const [failedPhoto, setFailedPhoto] = useState<string>()
  const user = auth.user
  const googleProfile = user?.providerData?.find(profile => profile.providerId === 'google.com')
  const name =
    user?.displayName?.trim() || googleProfile?.displayName?.trim() || user?.email || (user ? 'Signed in' : 'Guest')
  const photo = googleProfile?.photoURL || user?.photoURL

  useEffect(() => {
    const menu = disclosure.current
    if (!open || !menu) return
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !menu.contains(event.target)) setOpen(false)
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', dismissOutside)
    document.addEventListener('focusin', dismissOutside)
    document.addEventListener('keydown', dismissOnEscape)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside)
      document.removeEventListener('focusin', dismissOutside)
      document.removeEventListener('keydown', dismissOnEscape)
    }
  }, [open])

  return (
    <div className="account-menu" ref={disclosure}>
      <button
        type="button"
        className="account-trigger"
        ref={trigger}
        aria-label="Account"
        title="Account"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(value => !value)}
      >
        {photo?.startsWith('https://') && photo !== failedPhoto ? (
          <img
            key={photo}
            className="account-photo"
            src={photo}
            width="36"
            height="36"
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setFailedPhoto(photo)}
          />
        ) : (
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
            <circle cx="12" cy="7.5" r="4" />
            <path d="M4 20a8 8 0 0 1 16 0c0 .55-.45 1-1 1H5c-.55 0-1-.45-1-1Z" />
          </svg>
        )}
      </button>
      <div id={panelId} className="account-panel" hidden={!open}>
        <span className="account-name" id={panelId + '-identity'} dir="auto">
          {name}
        </span>
        {user ? (
          <button
            type="button"
            className="account-action"
            aria-busy={auth.busy}
            aria-describedby={panelId + '-identity'}
            disabled={
              auth.busy ||
              cloud?.busy ||
              (cloud?.pending && !cloud.canSignOutWithPending) ||
              (!cloud?.ready && !cloud?.error)
            }
            onClick={() => void auth.logout()}
          >
            <span className="account-action-face">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10 4H5v16h5m5-13 5 5-5 5m-6-5h11" />
              </svg>
              Sign out
            </span>
          </button>
        ) : (
          <>
            <GoogleSignInButton busy={auth.busy} onClick={() => void auth.login()} />
            <p>You stay signed in on this browser until you sign out.</p>
          </>
        )}
        <button
          type="button"
          className="account-action"
          aria-current={settingsActive ? 'page' : undefined}
          onClick={() => {
            setOpen(false)
            trigger.current?.focus()
            onSettings()
          }}
        >
          <span className="account-action-face">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10" />
              <circle cx="9" cy="6" r="2" />
              <circle cx="15" cy="12" r="2" />
              <circle cx="9" cy="18" r="2" />
            </svg>
            Settings
          </span>
        </button>
        {!user && unsaved && <p>Unsaved guest changes stay in this tab. Sign out to return to them.</p>}
        {auth.error && <p className="account-error">{auth.error}</p>}
      </div>
    </div>
  )
}
