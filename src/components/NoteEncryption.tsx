import { useId, useRef, useState, type FormEvent } from 'react'
import { validateNotePassword } from '../cloud/noteCrypto'

type PasswordAction = (password: string, remember: boolean) => Promise<void>
/** Password inputs submit text. Only a file input could submit anything else. */
const fieldText = (value: FormDataEntryValue | null) => (typeof value === 'string' ? value : '')
const trustHelp =
  'Unlock encrypted notes automatically whenever this browser is signed in to your account. Only trust a private browser.'

function TrustBrowser({
  checked,
  onChange,
  disabled,
}: { checked?: boolean; onChange?: (remember: boolean) => void; disabled?: boolean } = {}) {
  const helpId = useId()
  return (
    <>
      <label className="trust-choice">
        <input
          type="checkbox"
          name="remember"
          aria-describedby={helpId}
          checked={checked}
          disabled={disabled}
          onChange={onChange && (event => onChange(event.currentTarget.checked))}
        />
        Trust this browser after sign-out
      </label>
      <p id={helpId} className="data-copy">
        {trustHelp}
      </p>
    </>
  )
}

function AccountField({ email }: { email: string }) {
  return (
    <>
      <p className="data-copy">
        Signed in as <strong>{email}</strong>.
      </p>
      <input type="text" name="username" autoComplete="username" defaultValue={email} hidden />
    </>
  )
}

export function TurnOffEncryption({
  email,
  busy,
  onConfirm,
}: {
  email: string
  busy: boolean
  onConfirm: () => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  const confirm = () => {
    if (busy) return
    dialog.current?.close()
    void onConfirm()
  }
  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => dialog.current?.showModal()}
      >
        Continue turning off encryption
      </button>
      <dialog ref={dialog} className="confirm-dialog" aria-labelledby={titleId} aria-describedby={descriptionId}>
        <h2 id={titleId}>Continue turning off encryption?</h2>
        <p>
          <strong>{email}</strong>
        </p>
        <p id={descriptionId}>
          Authorized Firebase administrators will be able to read the text of your existing and future synced notes.
          Google sign-in still protects access to your journal.
        </p>
        <p>This browser will finish decrypting the remaining notes.</p>
        <div className="data-actions">
          <button type="button" className="btn btn-ghost" autoFocus onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" disabled={busy} onClick={confirm}>
            Decrypt synced notes
          </button>
        </div>
      </dialog>
    </>
  )
}

interface EncryptionActions {
  enabled: boolean
  busy: boolean
  remembered: boolean
  email: string
  onEnable: PasswordAction
  onVerifyPassword: (password: string) => Promise<void>
  onSetTrust: (remember: boolean) => Promise<void>
  onLock: () => Promise<void>
  onDisable: (remember: boolean) => Promise<void>
}

export function EncryptionSetting(props: EncryptionActions) {
  return (
    <section className="data-group encryption-setting" aria-label="Note encryption">
      <h3>Note encryption</h3>
      <PasswordDialog key={props.email + ':' + props.enabled} {...props} />
    </section>
  )
}

function PasswordDialog({
  enabled,
  busy,
  remembered,
  email,
  onEnable,
  onVerifyPassword,
  onSetTrust,
  onLock,
  onDisable,
}: EncryptionActions) {
  const dialog = useRef<HTMLDialogElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const passwordInput = useRef<HTMLInputElement>(null)
  const verification = useRef(0)
  const savingTrust = useRef(false)
  const [stage, setStage] = useState<'password' | 'checking' | 'saving' | 'confirm'>('password')
  const [remember, setRemember] = useState(remembered)
  const [error, setError] = useState('')
  const id = useId()
  const action = enabled ? 'Decrypt' : 'Encrypt'
  const checking = stage === 'checking'
  const pending = checking || stage === 'saving' || busy

  const reset = () => {
    verification.current++
    form.current?.reset()
    setStage('password')
    setRemember(remembered)
    setError('')
  }
  const close = () => {
    if (savingTrust.current) return
    reset()
    dialog.current?.close()
  }
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || stage !== 'password' || savingTrust.current || !dialog.current?.open) return
    const fields = new FormData(event.currentTarget)
    const password = fieldText(fields.get(enabled ? 'password' : 'new-password'))
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    const saveTrust = submitter?.getAttribute('value') === 'trust'
    const attempt = ++verification.current
    setError('')
    try {
      if (!enabled) {
        validateNotePassword(password)
        if (password !== fields.get('confirm-password'))
          throw new Error('Enter the same journal password in both fields.')
        close()
        await onEnable(password, remember)
      } else {
        if (!saveTrust || remember) {
          setStage('checking')
          await onVerifyPassword(password)
          if (attempt !== verification.current || !dialog.current?.open) return
          if (passwordInput.current) passwordInput.current.value = ''
        }
        if (saveTrust) {
          savingTrust.current = true
          setStage('saving')
          try {
            await onSetTrust(remember)
          } finally {
            savingTrust.current = false
          }
          if (dialog.current?.open) close()
        } else {
          setStage('confirm')
        }
      }
    } catch (e) {
      if (attempt !== verification.current || !dialog.current?.open) return
      setError(
        e instanceof Error
          ? e.message
          : saveTrust
            ? 'Could not save your browser trust preference. Try again.'
            : 'Check your journal password.',
      )
      setStage('password')
      if (enabled && passwordInput.current) {
        passwordInput.current.value = ''
        passwordInput.current.focus()
      }
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-haspopup="dialog"
        disabled={busy}
        onClick={() => {
          reset()
          dialog.current?.showModal()
        }}
      >
        {action}
      </button>
      <dialog
        ref={dialog}
        className="confirm-dialog password-dialog"
        aria-labelledby={id + '-title'}
        onCancel={event => {
          if (savingTrust.current) event.preventDefault()
        }}
        onClose={() => {
          if (!dialog.current?.open) reset()
        }}
      >
        <h2 id={id + '-title'}>{action} notes</h2>
        {stage === 'confirm' ? (
          <>
            <p>
              Confirm your Google account to decrypt the existing and future synced notes for <strong>{email}</strong>.
              Authorized Firebase administrators will be able to read their text.
            </p>
            <div className="data-actions">
              <button type="button" className="btn btn-ghost" autoFocus onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={busy}
                onClick={() => {
                  close()
                  void onDisable(remember)
                }}
              >
                Confirm with Google
              </button>
            </div>
          </>
        ) : (
          <form
            ref={form}
            id={enabled ? 'decrypt-journal' : 'create-journal-password'}
            method="post"
            onSubmit={event => void submit(event)}
            onInput={() => setError('')}
          >
            <AccountField email={email} />
            {enabled ? (
              <p className="data-copy">
                Authorized Firebase administrators will be able to read your existing and future synced notes after
                decryption.
              </p>
            ) : (
              <p className="data-copy">
                Your browser encrypts synced note text. Session dates, strains, amounts and moods stay readable.
              </p>
            )}
            <label className="field-label" htmlFor={id + '-password'}>
              {enabled ? 'Journal password' : 'New journal password'}
            </label>
            <input
              ref={passwordInput}
              className="input"
              type="password"
              id={id + '-password'}
              name={enabled ? 'password' : 'new-password'}
              autoComplete={enabled ? 'current-password' : 'new-password'}
              minLength={enabled ? undefined : 15}
              aria-describedby={enabled ? undefined : id + '-help'}
              readOnly={pending}
              required
            />
            {!enabled && (
              <>
                <p id={id + '-help'} className="field-hint">
                  Use at least 15 characters. Save it in your password manager so you can open your notes on another
                  device.
                </p>
                <label className="field-label" htmlFor={id + '-confirm'}>
                  Confirm journal password
                </label>
                <input
                  className="input"
                  type="password"
                  id={id + '-confirm'}
                  name="confirm-password"
                  autoComplete="new-password"
                  minLength={15}
                  required
                />
                <p className="field-hint">Losing this password can permanently lock you out of your notes.</p>
              </>
            )}
            <div className="password-trust">
              <TrustBrowser checked={remember} onChange={setRemember} disabled={pending} />
              {enabled && (
                <button
                  className="link"
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    close()
                    void onLock()
                  }}
                >
                  {remembered ? 'Lock this tab and forget this browser' : 'Lock this tab'}
                </button>
              )}
            </div>
            {error && (
              <p className="sync-error" role="alert">
                {error}
              </p>
            )}
            {checking && (
              <p className="field-hint" role="status">
                Checking your password…
              </p>
            )}
            {stage === 'saving' && (
              <p className="field-hint" role="status">
                Saving your trust preference…
              </p>
            )}
            <div className="data-actions">
              <button type="button" className="btn btn-ghost" disabled={stage === 'saving'} onClick={close}>
                Cancel
              </button>
              <button type="submit" className={enabled ? 'btn btn-danger' : 'btn btn-primary'} disabled={pending}>
                {action}
              </button>
              {enabled && remember !== remembered && (
                <button
                  type="submit"
                  value="trust"
                  formNoValidate={!remember}
                  className="btn btn-ghost"
                  disabled={pending}
                >
                  Save trust preference
                </button>
              )}
            </div>
          </form>
        )}
      </dialog>
    </>
  )
}

export function UnlockNotes({ email, busy, onUnlock }: { email: string; busy: boolean; onUnlock: PasswordAction }) {
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const password = fieldText(data.get('password'))
    if (password) void onUnlock(password, data.has('remember'))
  }
  return (
    <form id="unlock-journal" method="post" onSubmit={submit}>
      <h1>Unlock your journal</h1>
      <AccountField email={email} />
      <label className="field-label" htmlFor="journal-password">
        Journal password
      </label>
      <input
        className="input field"
        type="password"
        id="journal-password"
        name="password"
        autoComplete="current-password"
        required
      />
      <TrustBrowser />
      <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>
        Unlock
      </button>
    </form>
  )
}
