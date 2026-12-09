import { useId, useRef, useState, type FormEvent } from 'react'
import { validateNotePassword } from '../cloud/noteCrypto'

type PasswordAction = (password: string, remember: boolean) => Promise<void>
const trustHelp = 'A trusted browser unlocks your notes when you sign back in to the same account in this browser profile. Avoid this on shared browsers.'

function TrustBrowser() {
  const helpId = useId()
  return <>
    <label className="trust-choice"><input type="checkbox" name="remember" aria-describedby={helpId} />
      Trust this browser after sign-out</label>
    <p id={helpId} className="data-copy">{trustHelp}</p>
  </>
}

function AccountField({ email }: { email: string }) {
  return <>
    <p className="data-copy">Signed in as <strong>{email}</strong>.</p>
    <input type="text" name="username" autoComplete="username" defaultValue={email} hidden />
  </>
}

function NewJournalPassword({ email, busy, onEnable }: { email: string; busy: boolean; onEnable: PasswordAction }) {
  const [error, setError] = useState('')
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get('new-password') ?? '')
    try {
      validateNotePassword(password)
      if (password !== data.get('confirm-password')) throw new Error('The passwords do not match. Enter the same journal password in both fields.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Check your journal password.')
      return
    }
    void onEnable(password, data.has('remember'))
  }
  return <form id="create-journal-password" method="post" onSubmit={submit} onInput={() => setError('')}>
    <AccountField email={email} />
    <p id="new-password-help" className="data-copy">Use a passphrase of at least 15 characters, or let a password manager such as Google Password Manager generate and save one.</p>
    <label className="field-label" htmlFor="new-journal-password">New journal password</label>
    <input className="input field" type="password" id="new-journal-password" name="new-password"
      autoComplete="new-password" aria-describedby="new-password-help" minLength={15} required />
    <label className="field-label" htmlFor="confirm-journal-password">Confirm journal password</label>
    <input className="input field" type="password" id="confirm-journal-password" name="confirm-password"
      autoComplete="new-password" minLength={15} required />
    <p className="data-copy">Save your journal password before enabling encryption. Losing it can permanently lock you out of your notes. Resetting your Google password cannot recover it.</p>
    <TrustBrowser />
    <p className="data-copy">Earlier backups and exports can still contain readable notes.</p>
    {error && <p className="sync-error" role="alert">{error}</p>}
    <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Enable encryption</button>
  </form>
}

export function TurnOffEncryption({ email, busy, onConfirm, resume = false }: {
  email: string; busy: boolean; onConfirm: () => Promise<void>; resume?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const confirm = () => {
    if (busy) return
    dialog.current?.close()
    void onConfirm()
  }
  return <>
    <button type="button" className="btn btn-ghost btn-sm" aria-haspopup="dialog" disabled={busy}
      onClick={() => dialog.current?.showModal()}>{resume ? 'Continue turning off encryption' : 'Turn off encryption'}</button>
    <dialog ref={dialog} className="confirm-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}>
      <h2 id={titleId}>{resume ? 'Continue turning off encryption?' : 'Turn off encryption?'}</h2>
      <p><strong>{email}</strong></p>
      <p id={descriptionId}>Authorized Firebase administrators will be able to read the text of your existing and future synced notes. Google sign-in still protects access to your journal.</p>
      <p>{resume ? 'This browser will finish decrypting the remaining notes.' : 'Confirm your account with Google to begin.'}</p>
      <div className="data-actions">
        <button type="button" className="btn btn-ghost" autoFocus onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="button" className="btn btn-danger" disabled={busy} onClick={confirm}>Decrypt synced notes</button>
      </div>
    </dialog>
  </>
}

export function EncryptionSetting({ enabled, busy, remembered, email, onEnable, onRemember, onLock, onDisable }: {
  enabled: boolean; busy: boolean; remembered: boolean; email: string; onEnable: PasswordAction
  onRemember: () => Promise<void>; onLock: () => Promise<void>; onDisable: () => Promise<void>
}) {
  return <section className="data-group encryption-setting" aria-label="Encrypt data">
    <h3>Encrypt data</h3>
    <p className="data-copy">{enabled ? 'End-to-end encryption is on for synced note text.' : 'Protect existing and future synced note text with end-to-end encryption.'} Session dates, strains, amounts and moods stay readable.</p>
    {enabled ? <>
      {remembered
        ? <p className="data-copy" role="status">This browser is trusted. Signing back in to this account in this browser profile unlocks your notes.</p>
        : <p className="data-copy">{trustHelp}</p>}
      <div className="data-actions">
        {!remembered && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onRemember()}>Trust this browser after sign-out</button>}
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void onLock()}>
          {remembered ? 'Lock this tab and forget this browser' : 'Lock this tab'}</button>
        <TurnOffEncryption email={email} busy={busy} onConfirm={onDisable} />
      </div>
    </> : <details className="privacy-notice">
      <summary>Set up encryption</summary>
      <NewJournalPassword email={email} busy={busy} onEnable={onEnable} />
    </details>}
  </section>
}

export function UnlockNotes({ email, busy, onUnlock }: { email: string; busy: boolean; onUnlock: PasswordAction }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const password = String(data.get('password') ?? '')
    if (password) void onUnlock(password, data.has('remember'))
  }
  return <form id="unlock-journal" method="post" onSubmit={submit}>
    <h1>Unlock your journal</h1>
    <AccountField email={email} />
    <label className="field-label" htmlFor="journal-password">Journal password</label>
    <input className="input field" type="password" id="journal-password" name="password" autoComplete="current-password" required />
    <TrustBrowser />
    <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>Unlock</button>
  </form>
}
