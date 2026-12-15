import type { ReactNode } from 'react'
import { EncryptionSetting, TurnOffEncryption, UnlockNotes } from '../components/NoteEncryption'
import { PrivacySettings } from '../components/PrivacySettings'
import { journalDatabase } from './database'
import type { EncryptionView, EncryptionWork } from './encryptionView'
import type { NoteKey } from './noteCrypto'
import { SessionRepository } from './repository'
import type { AuthState } from './useAuth'
import { useNoteKey } from './useNoteKey'

const progress: Record<EncryptionWork, string> = {
  encrypt: 'Encrypting your notes…',
  decrypt: 'Turning off encryption…',
  unlock: 'Unlocking your notes…',
  lock: 'Locking this tab…',
}

/** Opens the journal once its notes can be read, and otherwise shows what has to happen first. */
export function AccountEncryption({
  auth,
  children,
}: {
  auth: AuthState
  children: (key: NoteKey | undefined, setting: (busy: boolean) => ReactNode) => ReactNode
}) {
  const uid = auth.user!.uid
  const email = auth.user!.email ?? uid
  const notes = useNoteKey(uid, auth.confirmAccount)

  if (notes.view === 'journal') {
    return (
      <>
        {notes.error && (
          <p className="sync-error" role="alert">
            {notes.error}
          </p>
        )}
        {children(notes.key, busy => (
          <EncryptionSetting
            enabled={notes.encrypted}
            busy={busy}
            remembered={notes.remembered}
            email={email}
            onEnable={notes.enable}
            onDisable={notes.disable}
            onLock={notes.lock}
            onVerifyPassword={notes.verifyPassword}
            onSetTrust={notes.setTrust}
          />
        ))}
      </>
    )
  }

  const erase = () =>
    auth.deleteAccount(async () => {
      await new SessionRepository(journalDatabase(), uid).eraseAccountData()
      return true
    })
  return (
    <main className="app note-gate">
      <section className="block data">
        <Gate view={notes.view} notes={notes} email={email} busy={auth.busy} />
        {(notes.error || auth.error) && (
          <p className="sync-error" role="alert">
            {notes.error || auth.error}
          </p>
        )}
        <div className="data-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!!notes.working || auth.busy}
            onClick={() => void auth.logout()}
          >
            Sign out
          </button>
        </div>
      </section>
      {!notes.working && notes.encrypted && (
        <details>
          <summary>Privacy &amp; storage</summary>
          <PrivacySettings
            busy={auth.busy}
            options={{ account: { email, pending: auth.busy, forget: auth.forgetDevice, erase } }}
          />
        </details>
      )}
    </main>
  )
}

function Gate({
  view,
  notes,
  email,
  busy,
}: {
  view: Exclude<EncryptionView, 'journal'>
  notes: ReturnType<typeof useNoteKey>
  email: string
  busy: boolean
}) {
  switch (view) {
    case 'working':
    case 'encrypting':
      return <p role="status">{progress[notes.working ?? 'encrypt']} Keep this tab open.</p>
    case 'policy-error':
      return (
        <>
          <p className="sync-error" role="alert">
            {notes.policyError}
          </p>
          <button className="btn btn-ghost btn-sm" onClick={notes.retryPolicy}>
            Retry
          </button>
        </>
      )
    case 'finishing-decryption':
      return <p role="status">Finishing the sync of your decrypted notes…</p>
    case 'checking':
      return (
        <p role="status">
          Checking journal encryption… Connect to the internet if this is your first visit on this device.
        </p>
      )
    case 'locked':
      return <UnlockNotes email={email} busy={busy || !!notes.working} onUnlock={notes.unlock} />
    case 'resume-decryption':
      return (
        <>
          <h1>Finish turning off encryption</h1>
          <p className="data-copy">Decryption has started. You can finish it here with this journal unlocked.</p>
          <TurnOffEncryption email={email} busy={busy} onConfirm={notes.disable} />
        </>
      )
    case 'resume-encryption':
      return (
        <>
          <h1>Finish encrypting your notes</h1>
          <p className="data-copy">
            Some earlier notes may still be readable in the cloud. Reconnect and resume encryption.
          </p>
          <button className="btn btn-primary btn-sm" onClick={() => void notes.resumeEncryption()}>
            Resume encryption
          </button>
        </>
      )
    default:
      return view satisfies never
  }
}
