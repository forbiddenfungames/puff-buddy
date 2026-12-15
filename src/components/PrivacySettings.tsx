import { useRef, useState, type ReactNode } from 'react'

type Action = { label: string; description: string; run: () => void | Promise<void> }

export interface PrivacyOptions {
  encryption?: ReactNode
  clearGuest?: () => void
  /** Clearing remounts the journal, so its confirmation is kept by the owner. */
  guestCleared?: boolean
  account?: {
    email: string
    forget: () => Promise<void>
    erase: () => Promise<void>
    pending: boolean
  }
}

export function PrivacySettings({ options, busy }: { options: PrivacyOptions; busy: boolean }) {
  const { account, clearGuest, guestCleared } = options
  const dialog = useRef<HTMLDialogElement>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [error, setError] = useState('')
  const ask = (next: Action) => {
    setAction(next)
    setError('')
    dialog.current?.showModal()
  }
  const confirm = async () => {
    if (!action || busy || account?.pending) return
    dialog.current?.close()
    try {
      await action.run()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not clear this device. Check your browser settings.')
    }
  }

  return (
    <section className="block data privacy" aria-labelledby="privacy-title">
      <h2 className="block-title" id="privacy-title">
        Privacy &amp; storage
      </h2>
      <p className="data-copy">
        {account ? (
          <>
            Signed in as <strong>{account.email}</strong>. You stay signed in on this browser until you sign out. It
            saves loaded sessions for offline use, and copies can remain after sign-out. Choose{' '}
            <strong>Forget this device</strong> to clear them.
          </>
        ) : (
          'Guest sessions and unfinished strain searches are saved in this browser. Anyone using this browser profile can see them.'
        )}
      </p>
      {options.encryption ??
        (!account && (
          <div className="data-group guest-encryption">
            <h3>Note encryption</h3>
            <p className="data-copy">Sign in from Account to protect synced note text with a journal password.</p>
          </div>
        ))}
      <details className="privacy-notice">
        <summary>How Puff Buddy uses your data</summary>
        <p>
          Signing in with Google links your Puff Buddy account to your identity. New signed-in sessions, including
          times, strains, amounts, moods and notes, sync to Google Firebase. Guest history moves only when you choose to
          upload it.
        </p>
        <p>
          Access rules limit each account to its own records. Project administrators can read journal fields stored in
          Firebase. With note encryption enabled, the browser encrypts note text before syncing and unlocks it with your
          journal password. App Check may use Google reCAPTCHA Enterprise to protect sync.
        </p>
        <p>
          Deleted content is erased from the live database. Record IDs prevent old imports from restoring it. Account
          deletion keeps only a user ID marker to block writes from old logins. Failed uploads and older recovery copies
          can remain in this browser.
        </p>
        <p>
          Exported files and clipboard copies are unencrypted. Session sharing includes times and strain names, with
          notes off by default. Opening a Leafly link sends the strain or custom search to Leafly.
        </p>
      </details>
      <div className="data-actions">
        {clearGuest && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={busy}
            onClick={() =>
              ask({
                label: 'Clear device history',
                run: clearGuest,
                description:
                  'Permanently remove every signed-out session, the current session and your saved draft from this browser. Cloud accounts and downloaded files are unaffected.',
              })
            }
          >
            Clear device history
          </button>
        )}
        {account && (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={busy || account.pending}
              onClick={() =>
                ask({
                  label: 'Forget this device',
                  run: account.forget,
                  description:
                    'Sign out, remove this browser’s trusted access to the account, and clear its drafts, unfinished uploads and recovery copies. Clear the offline database for this app in this browser, including other accounts’ cached data. Close other tabs after they sync. Guest history and cloud records will stay.',
                })
              }
            >
              Forget this device
            </button>
            <button
              type="button"
              className="link link-danger"
              disabled={busy || account.pending}
              onClick={() =>
                ask({
                  label: 'Delete account',
                  run: account.erase,
                  description:
                    'Confirm with Google to permanently erase all cloud sessions, moods, notes, this account’s local recovery copies and your Puff Buddy sign-in. This also clears this app’s offline database in this browser. Your Google account, guest history, downloads and copies on other devices are unaffected. This cannot be undone.',
                })
              }
            >
              Delete account
            </button>
          </>
        )}
      </div>
      {guestCleared && !action && (
        <p role="status" className="data-status">
          Guest history and the saved draft were cleared.
        </p>
      )}
      {error && (
        <p role="alert" className="sync-error">
          {error}
        </p>
      )}
      <dialog
        ref={dialog}
        className="confirm-dialog"
        aria-labelledby="privacy-confirm"
        aria-describedby="privacy-description"
      >
        <h2 id="privacy-confirm">{action?.label}?</h2>
        {account && (
          <p>
            <strong>{account.email}</strong>
          </p>
        )}
        <p id="privacy-description">{action?.description}</p>
        <div className="data-actions">
          <button type="button" className="btn btn-ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy || account?.pending}
            onClick={() => void confirm()}
          >
            {action?.label}
          </button>
        </div>
      </dialog>
    </section>
  )
}
