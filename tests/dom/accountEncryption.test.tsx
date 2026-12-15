import './register'
import {
  calls,
  failure,
  goOffline,
  goOnline,
  google,
  keyStorage,
  person,
  policyServer,
  resetCloud,
  server,
  settle,
  trustedKeys,
  vault,
} from './fakeCloud'
import { until } from './helpers'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { deriveNoteKey, generateNoteSalt, type NoteKey } from '../../src/cloud/noteCrypto'
import { notePolicyCacheKey, rememberNoteKey } from '../../src/cloud/deviceNoteKey'

const { useAuth } = await import('../../src/cloud/useAuth')
const { AccountEncryption } = await import('../../src/cloud/AccountEncryption')

afterEach(resetCloud)

const password = 'correct horse battery staple'
const salt = generateNoteSalt()
const key = await deriveNoteKey('alice', password, salt)
const policy = (status: string, from: NoteKey = key) => ({ version: 2, keyId: from.keyId, salt, status })
const off = (from: NoteKey = key) => ({ version: 2, keyId: from.keyId, status: 'off' })

/** Signs in and shows the key that the journal would receive. */
function Account() {
  const auth = useAuth()
  return (
    auth.user && (
      <AccountEncryption auth={auth}>
        {(opened, setting) => (
          <>
            <h1>Journal</h1>
            <p>Key: {opened?.keyId ?? 'none'}</p>
            {setting(false)}
          </>
        )}
      </AccountEncryption>
    )
  )
}
async function openAccount(data?: unknown) {
  google.client.currentUser = person('alice')
  policyServer.data = data
  const view = render(<Account />)
  await settle()
  return { user: userEvent.setup(), ...view }
}
const journal = () => screen.queryByRole('heading', { name: 'Journal' })
const openedWith = (keyId: string) => until(() => screen.queryByText('Key: ' + keyId))
const unlockForm = () => screen.findByRole('heading', { name: 'Unlock your journal' })
const dialog = () => within(document.querySelector<HTMLDialogElement>('dialog.password-dialog')!)
const trust = { name: 'Trust this browser after sign-out' }
type User = ReturnType<typeof userEvent.setup>

async function unlock(user: User, typed = password, remember = false) {
  await unlockForm()
  await user.type(screen.getByLabelText('Journal password'), typed)
  if (remember) await user.click(screen.getByRole('checkbox', trust))
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
}
async function enable(user: User, remember = false) {
  await user.click(screen.getByRole('button', { name: 'Encrypt' }))
  await user.type(dialog().getByLabelText('New journal password'), password)
  await user.type(dialog().getByLabelText('Confirm journal password'), password)
  if (remember) await user.click(dialog().getByRole('checkbox', trust))
  await user.click(dialog().getByRole('button', { name: 'Encrypt' }))
}
async function disable(user: User) {
  await user.click(screen.getByRole('button', { name: 'Decrypt' }))
  await user.type(dialog().getByLabelText('Journal password'), password)
  await user.click(dialog().getByRole('button', { name: 'Decrypt' }))
  await user.click(await dialog().findByRole('button', { name: 'Confirm with Google' }))
}
/** Holds the migration until the returned function is called. */
function pauseVault() {
  let finish!: () => void
  const paused = new Promise<void>(resolve => {
    finish = resolve
  })
  vault.work = () => paused
  return async () => {
    finish()
    await settle()
  }
}

test('the journal stays closed until the server confirms that notes are not encrypted', async () => {
  policyServer.answers = false
  await openAccount()
  assert.ok(!journal())
  assert.ok(screen.getByText(/Checking journal encryption/))
  act(() => policyServer.send(undefined, true))
  assert.ok(!journal(), 'a cache without the setting proves nothing')

  act(() => policyServer.send(undefined))
  await openedWith('none')
})

test('a journal confirmed as unencrypted earlier opens once the device is offline', async () => {
  localStorage.setItem(notePolicyCacheKey('alice'), 'null')
  policyServer.answers = false
  await openAccount()
  act(() => policyServer.send(undefined, true))
  assert.ok(!journal(), 'online, another device may have turned encryption on since')
  goOffline()
  await openedWith('none')
})

test('turning encryption on hides the journal until every note is encrypted', async () => {
  const finish = pauseVault()
  const { user } = await openAccount()
  await enable(user)
  await until(() => screen.queryByText(/Encrypting your notes… Keep this tab open/))
  await until(() => calls.includes('encrypt notes'))
  assert.ok(!journal())
  assert.ok(calls.indexOf('wait for writes') < calls.indexOf('encrypt notes'), 'queued notes are sent first')

  await finish()
  const { keyId } = policyServer.data as { keyId: string }
  await openedWith(keyId)
  assert.deepEqual(policyServer.data, { ...(policyServer.data as object), version: 2, status: 'ready' })
  assert.equal(trustedKeys.size, 0, 'the browser is not trusted unless asked')
})

test('encryption cannot be turned on without a connection', async () => {
  const { user } = await openAccount()
  goOffline()
  await enable(user)
  assert.match((await screen.findByRole('alert')).textContent, /Connect to the internet to turn on encryption/)
  assert.equal(policyServer.data, undefined)
  await openedWith('none')
})

test('a trusted browser keeps a key that cannot be exported and opens the journal by itself', async () => {
  const first = await openAccount()
  await enable(first.user, true)
  await until(journal)
  const { keyId } = policyServer.data as { keyId: string }
  await openedWith(keyId)
  const saved = trustedKeys.get('alice') as { key: CryptoKey; keyId: string }
  assert.equal(saved.keyId, keyId)
  assert.equal(saved.key.extractable, false)
  assert.ok(!JSON.stringify({ ...localStorage }).includes(password), 'the password is never stored')

  first.unmount()
  await openAccount(policyServer.data)
  await openedWith(keyId)
})

test('a wrong password is refused and the right one unlocks for this visit only', async () => {
  const first = await openAccount(policy('ready'))
  await unlock(first.user, 'a different long password')
  assert.match((await screen.findByRole('alert')).textContent, /Incorrect journal password/)
  assert.ok(!journal())

  await first.user.clear(screen.getByLabelText('Journal password'))
  await unlock(first.user)
  await openedWith(key.keyId)
  first.unmount()
  await openAccount(policy('ready'))
  await unlockForm()
})

test('a key trusted for an earlier password does not open a newer enrollment', async () => {
  const old = await deriveNoteKey('alice', 'an earlier long password', salt)
  await rememberNoteKey('alice', old)
  await openAccount(policy('ready'))
  await unlockForm()
  assert.ok(!journal())
})

test('unlocking still works when the browser cannot save its trust', async () => {
  const { user } = await openAccount(policy('ready'))
  await unlockForm()
  keyStorage.available = false
  await unlock(user, password, true)
  await openedWith(key.keyId)
  assert.match(screen.getByRole('alert').textContent, /unlocked for this visit.*could not save your trust preference/)
})

test('locking forgets the trusted key and asks for the password again', async () => {
  await rememberNoteKey('alice', key)
  const { user } = await openAccount(policy('ready'))
  await openedWith(key.keyId)
  await user.click(screen.getByRole('button', { name: 'Decrypt' }))
  await user.click(dialog().getByRole('button', { name: 'Lock this tab and forget this browser' }))
  await unlockForm()
  assert.equal(trustedKeys.size, 0)
})

test('turning encryption off needs the Google account, then retires the trusted key', async () => {
  await rememberNoteKey('alice', key)
  const { user } = await openAccount(policy('ready'))
  await openedWith(key.keyId)

  google.popup = () => {
    throw failure('auth/popup-closed-by-user')
  }
  await disable(user)
  assert.match((await screen.findByRole('alert')).textContent, /cancelled/)
  assert.ok(!calls.includes('decrypt notes'))
  await openedWith(key.keyId)

  google.popup = () => person('alice')
  const finish = pauseVault()
  await disable(user)
  await until(() => screen.queryByText(/Turning off encryption… Keep this tab open/))
  assert.ok(!journal())
  await finish()
  await openedWith('none')
  assert.deepEqual(policyServer.data, off())
  assert.equal(trustedKeys.size, 0)
})

test('an interrupted decryption can be finished after unlocking', async () => {
  const { user } = await openAccount(policy('decrypting'))
  await unlock(user)
  await screen.findByRole('heading', { name: 'Finish turning off encryption' })
  assert.ok(!journal())
  await user.click(screen.getByRole('button', { name: 'Continue turning off encryption' }))
  await user.click(screen.getByRole('button', { name: 'Decrypt synced notes' }))
  await openedWith('none')
  assert.ok(!calls.includes('verify alice'), 'the account was already confirmed when decryption started')
})

test('interrupted encryption resumes after unlocking, and again after a lost connection', async () => {
  vault.work = async () => {
    throw failure('unavailable')
  }
  const { user } = await openAccount(policy('migrating'))
  await unlock(user)
  await screen.findByRole('heading', { name: 'Finish encrypting your notes' })
  assert.match(screen.getByRole('alert').textContent, /connection is needed/)
  assert.equal(calls.filter(call => call === 'encrypt notes').length, 1, 'a failure is not retried in a loop')
  await user.click(screen.getByRole('button', { name: 'Resume encryption' }))
  await waitFor(() => assert.equal(calls.filter(call => call === 'encrypt notes').length, 2))
  assert.ok(!journal())

  vault.work = async () => {}
  goOffline()
  await goOnline()
  await openedWith(key.keyId)
})

test('an unreadable or unknown encryption setting never opens the journal', async () => {
  const { user } = await openAccount({ version: 3, future: true })
  assert.match(screen.getByRole('alert').textContent, /unfamiliar encryption setting/)
  assert.ok(!journal())

  act(() => {
    for (const watch of policyServer.watches) watch.fail()
  })
  assert.match(screen.getByRole('alert').textContent, /Could not verify journal encryption/)
  assert.ok(!journal())

  policyServer.data = undefined
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  await openedWith('none')
})

test('encryption turned on elsewhere closes an open journal', async () => {
  await openAccount()
  await openedWith('none')
  act(() => policyServer.set(policy('ready')))
  await unlockForm()
  assert.ok(!journal())
})

test('encryption turned off elsewhere drops the key here', async () => {
  await rememberNoteKey('alice', key)
  await openAccount(policy('ready'))
  await openedWith(key.keyId)
  act(() => policyServer.set(off()))
  await openedWith('none')
  await waitFor(() => assert.equal(trustedKeys.size, 0))
})

test('a locked journal can still be signed out of or deleted without the password', async () => {
  const { user } = await openAccount(policy('ready'))
  await unlockForm()
  await user.click(screen.getByText('Privacy & storage', { selector: 'summary' }))
  await user.click(screen.getByRole('button', { name: 'Delete account' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete account' }))
  await until(() => calls.includes('eraseAccountData'))
  assert.ok(!calls.includes('delete login alice'), 'the login stays until the records are gone')
  server.write('eraseAccountData').resolve()
  await until(() => calls.includes('delete login alice'))

  resetCloud()
  const next = await openAccount(policy('ready'))
  await unlockForm()
  await next.user.click(screen.getByRole('button', { name: 'Sign out' }))
  await waitFor(() => assert.deepEqual(calls, ['sign out', 'close database']))
})
