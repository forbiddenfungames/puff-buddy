import './register'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { EncryptionSetting, TurnOffEncryption, UnlockNotes } from '../../src/components/NoteEncryption'
import { resetBrowser } from './helpers'

afterEach(resetBrowser)

const password = 'correct horse battery staple'
type Call = [name: string, ...details: unknown[]]

function openSetting(overrides: Partial<ComponentProps<typeof EncryptionSetting>> = {}) {
  const calls: Call[] = []
  render(
    <EncryptionSetting
      enabled={false}
      busy={false}
      remembered={false}
      email="sam@example.test"
      onEnable={async (value, remember) => {
        calls.push(['enable', value, remember])
      }}
      onVerifyPassword={async value => {
        calls.push(['verify', value])
      }}
      onSetTrust={async remember => {
        calls.push(['trust', remember])
      }}
      onLock={async () => {
        calls.push(['lock'])
      }}
      onDisable={async remember => {
        calls.push(['disable', remember])
      }}
      {...overrides}
    />,
  )
  return calls
}

/** The dialog stays mounted while closed, so read its state from the element. */
const dialog = () => document.querySelector<HTMLDialogElement>('dialog.password-dialog')!
const inDialog = () => within(dialog())

test('Encrypt asks for the password twice and passes on the trust choice', async () => {
  const user = userEvent.setup()
  const calls = openSetting()
  await user.click(screen.getByRole('button', { name: 'Encrypt' }))
  assert.equal(dialog().open, true)
  assert.ok(inDialog().getByText('sam@example.test'))

  await user.type(inDialog().getByLabelText('New journal password'), password)
  await user.type(inDialog().getByLabelText('Confirm journal password'), password)
  await user.click(inDialog().getByRole('checkbox', { name: 'Trust this browser after sign-out' }))
  await user.click(inDialog().getByRole('button', { name: 'Encrypt' }))

  await waitFor(() => assert.deepEqual(calls, [['enable', password, true]]))
  assert.equal(dialog().open, false)
})

test('a short or mistyped password is refused before anything is sent', async () => {
  const user = userEvent.setup()
  const calls = openSetting()
  await user.click(screen.getByRole('button', { name: 'Encrypt' }))
  const first = inDialog().getByLabelText('New journal password')
  const second = inDialog().getByLabelText('Confirm journal password')

  await user.type(first, password)
  await user.type(second, password + '!')
  await user.click(inDialog().getByRole('button', { name: 'Encrypt' }))
  assert.equal((await inDialog().findByRole('alert')).textContent, 'Enter the same journal password in both fields.')

  await user.clear(first)
  assert.ok(!inDialog().queryByRole('alert'), 'typing clears the previous error')
  await user.type(first, 'too short')
  // Submit directly: browsers stop a too-short field before the form's own check runs.
  fireEvent.submit(first.closest('form')!)
  assert.equal(
    (await inDialog().findByRole('alert')).textContent,
    'Use a journal password between 15 and 1024 characters.',
  )

  assert.deepEqual(calls, [])
  assert.equal(dialog().open, true)
})

test('Decrypt checks the journal password, then needs a Google confirmation', async () => {
  const user = userEvent.setup()
  const checking = Promise.withResolvers<void>()
  let checked: string | undefined
  const calls = openSetting({
    enabled: true,
    onVerifyPassword: value => {
      checked = value
      return checking.promise
    },
  })

  await user.click(screen.getByRole('button', { name: 'Decrypt' }))
  const field = inDialog().getByLabelText<HTMLInputElement>('Journal password')
  await user.type(field, password)
  await user.click(inDialog().getByRole('button', { name: 'Decrypt' }))
  assert.ok(inDialog().getByText('Checking your password…'))
  assert.equal(field.readOnly, true)
  assert.equal(checked, password)
  assert.deepEqual(calls, [], 'nothing is decrypted while the password is being checked')

  checking.resolve()
  await user.click(await inDialog().findByRole('button', { name: 'Confirm with Google' }))
  await waitFor(() => assert.deepEqual(calls, [['disable', false]]))
  assert.equal(dialog().open, false)
})

test('a wrong password shows the reason, empties the field and keeps the dialog open', async () => {
  const user = userEvent.setup()
  const calls = openSetting({
    enabled: true,
    onVerifyPassword: async () => {
      throw new Error('Incorrect journal password. Please try again.')
    },
  })
  await user.click(screen.getByRole('button', { name: 'Decrypt' }))
  const field = inDialog().getByLabelText<HTMLInputElement>('Journal password')
  await user.type(field, 'not the right password')
  await user.click(inDialog().getByRole('button', { name: 'Decrypt' }))

  assert.equal((await inDialog().findByRole('alert')).textContent, 'Incorrect journal password. Please try again.')
  assert.equal(field.value, '')
  assert.ok(document.activeElement === field)
  assert.ok(!inDialog().queryByRole('button', { name: 'Confirm with Google' }))
  assert.deepEqual(calls, [])
})

test('trusting this browser checks the password first', async () => {
  const user = userEvent.setup()
  const calls = openSetting({ enabled: true, remembered: false })
  await user.click(screen.getByRole('button', { name: 'Decrypt' }))
  assert.ok(!inDialog().queryByRole('button', { name: 'Save trust preference' }))
  await user.click(inDialog().getByRole('checkbox', { name: 'Trust this browser after sign-out' }))
  await user.type(inDialog().getByLabelText('Journal password'), password)
  await user.click(inDialog().getByRole('button', { name: 'Save trust preference' }))

  await waitFor(() =>
    assert.deepEqual(calls, [
      ['verify', password],
      ['trust', true],
    ]),
  )
  await waitFor(() => assert.equal(dialog().open, false))
})

test('removing trust needs no password, and Lock forgets a trusted browser', async () => {
  const user = userEvent.setup()
  const calls = openSetting({ enabled: true, remembered: true })
  await user.click(screen.getByRole('button', { name: 'Decrypt' }))
  const trust = inDialog().getByRole<HTMLInputElement>('checkbox', { name: 'Trust this browser after sign-out' })
  assert.equal(trust.checked, true)
  await user.click(trust)
  await user.click(inDialog().getByRole('button', { name: 'Save trust preference' }))
  await waitFor(() => assert.deepEqual(calls, [['trust', false]]))
  await waitFor(() => assert.equal(dialog().open, false))

  await user.click(screen.getByRole('button', { name: 'Decrypt' }))
  assert.equal(
    inDialog().getByRole<HTMLInputElement>('checkbox', { name: 'Trust this browser after sign-out' }).checked,
    true,
    'reopening shows the saved preference until the parent reports the change',
  )
  await user.click(inDialog().getByRole('button', { name: 'Lock this tab and forget this browser' }))
  assert.deepEqual(calls, [['trust', false], ['lock']])
  assert.equal(dialog().open, false)
})

test('Cancel discards what was typed', async () => {
  const user = userEvent.setup()
  const calls = openSetting()
  await user.click(screen.getByRole('button', { name: 'Encrypt' }))
  await user.type(inDialog().getByLabelText('New journal password'), password)
  await user.click(inDialog().getByRole('button', { name: 'Cancel' }))
  assert.equal(dialog().open, false)

  await user.click(screen.getByRole('button', { name: 'Encrypt' }))
  assert.equal(inDialog().getByLabelText<HTMLInputElement>('New journal password').value, '')
  assert.deepEqual(calls, [])
})

test('the setting is unavailable while the journal is busy', () => {
  openSetting({ busy: true })
  assert.equal(screen.getByRole<HTMLButtonElement>('button', { name: 'Encrypt' }).disabled, true)
})

test('unlocking sends the password with the trust choice and ignores an empty form', async () => {
  const user = userEvent.setup()
  const calls: Call[] = []
  render(
    <UnlockNotes
      email="sam@example.test"
      busy={false}
      onUnlock={async (value, remember) => {
        calls.push(['unlock', value, remember])
      }}
    />,
  )
  assert.ok(screen.getByRole('heading', { name: 'Unlock your journal' }))
  fireEvent.submit(screen.getByLabelText('Journal password').closest('form')!)
  assert.deepEqual(calls, [])

  await user.type(screen.getByLabelText('Journal password'), password)
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
  await user.click(screen.getByRole('checkbox', { name: 'Trust this browser after sign-out' }))
  await user.click(screen.getByRole('button', { name: 'Unlock' }))
  assert.deepEqual(calls, [
    ['unlock', password, false],
    ['unlock', password, true],
  ])
})

test('an interrupted decryption continues only after confirmation', async () => {
  const user = userEvent.setup()
  let confirmed = 0
  render(
    <TurnOffEncryption
      email="sam@example.test"
      busy={false}
      onConfirm={async () => {
        confirmed++
      }}
    />,
  )
  await user.click(screen.getByRole('button', { name: 'Continue turning off encryption' }))
  const confirm = document.querySelector<HTMLDialogElement>('dialog')!
  assert.equal(confirm.open, true)
  await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
  assert.equal(confirm.open, false)
  assert.equal(confirmed, 0)

  await user.click(screen.getByRole('button', { name: 'Continue turning off encryption' }))
  await user.click(within(confirm).getByRole('button', { name: 'Decrypt synced notes' }))
  assert.equal(confirmed, 1)
  assert.equal(confirm.open, false)
})
