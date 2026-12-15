import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { EncryptionSetting, UnlockNotes } from '../src/components/NoteEncryption'
import { readPolicySnapshot } from '../src/cloud/useNoteEncryptionPolicy'

const noop = async () => {}
const email = 'owner@example.com'
const actions = { email, onEnable: noop, onVerifyPassword: noop, onSetTrust: noop, onLock: noop, onDisable: noop }

function credentialForm(html: string, trusted = false) {
  assert.match(html, /<form[^>]*method="post"/i)
  const fields = html.match(/<input[^>]*>/g) ?? []
  const username = fields.find(f => /autocomplete="username"/i.test(f))
  assert.ok(username)
  assert.match(username, /value="owner@example.com"/)
  assert.match(username, /name="username"/)
  assert.match(html, /type="submit"/)
  assert.match(html, /Trust this browser after sign-out/)
  const checkbox = fields.find(f => /type="checkbox"/i.test(f))
  assert.ok(checkbox)
  assert.equal(/\bchecked\b/i.test(checkbox), trusted)
  return fields.filter(f => /type="password"/.test(f))
}

function passwordDialog(enabled: boolean, remembered: boolean, busy = false) {
  const html = renderToStaticMarkup(
    <EncryptionSetting {...actions} enabled={enabled} busy={busy} remembered={remembered} />,
  )
  const dialog = html.match(/<dialog\b[^>]*>[\s\S]*?<\/dialog>/)?.[0]
  assert.ok(dialog, 'the encryption control has a password dialog')
  assert.doesNotMatch(dialog, /<dialog[^>]*\bopen\b/i)
  assert.match(dialog, /aria-labelledby="/)
  const row = html.replace(dialog, '')
  const action = enabled ? 'Decrypt' : 'Encrypt'
  const controls = row.match(/<button\b[^>]*>[\s\S]*?<\/button>/g) ?? []
  assert.equal(controls.length, 1, 'Settings exposes one action outside its dialog')
  assert.match(controls[0], new RegExp('>' + action + '</button>'))
  assert.match(controls[0], /aria-haspopup="dialog"/)
  assert.equal(/\bdisabled\b/.test(controls[0]), busy)
  assert.doesNotMatch(row, /<input|<form|Trust this browser after sign-out|Lock this tab/)
  assert.match(dialog, />Cancel<\/button>/)
  return dialog
}

test('Encrypt is the sole settings action and opens setup fields for a password manager', () => {
  const dialog = passwordDialog(false, false)
  const passwords = credentialForm(dialog)
  assert.equal(passwords.length, 2)
  for (const field of passwords) {
    assert.match(field, /autocomplete="new-password"/i)
    assert.match(field, /minlength="15"/i)
    assert.match(field, /required/)
  }
  assert.match(dialog, /Confirm journal password/i)
  assert.match(dialog, />Encrypt<\/button>/)
})

test('Decrypt is the sole settings action and uses the current password and the saved trust choice', () => {
  for (const remembered of [true, false]) {
    const dialog = passwordDialog(true, remembered)
    const passwords = credentialForm(dialog, remembered)
    assert.equal(passwords.length, 1)
    assert.match(passwords[0], /autocomplete="current-password"/i)
    assert.match(passwords[0], /required/)
    assert.doesNotMatch(dialog, /autocomplete="new-password"/i)
    assert.match(dialog, /authorized (Firebase )?administrators/i)
    assert.match(dialog, /existing and future/i)
  }
})

test('the settings trigger is disabled while the journal is busy', () => {
  passwordDialog(false, false, true)
  passwordDialog(true, false, true)
})

test('unlock offers a single current-password field and optional trust', () => {
  const html = renderToStaticMarkup(<UnlockNotes email={email} busy={false} onUnlock={noop} />)
  const passwords = credentialForm(html)
  assert.equal(passwords.length, 1)
  assert.match(passwords[0], /autocomplete="current-password"/i)
  assert.match(passwords[0], /required/)
  assert.doesNotMatch(html, /new-password|Confirm with Google|Decrypt synced notes/i)
})

test('empty cache and malformed encryption settings never authorize a plaintext journal', () => {
  const policy = {
    version: 2 as const,
    salt: 'AAAAAAAAAAAAAAAAAAAAAA==',
    keyId: 'a'.repeat(64),
    status: 'ready' as const,
  }
  const off = { version: 2, status: 'off', keyId: policy.keyId }
  assert.equal(readPolicySnapshot(undefined, true, undefined), undefined)
  assert.deepEqual(readPolicySnapshot(undefined, true, policy), policy)
  assert.equal(readPolicySnapshot(undefined, true, null), undefined)
  assert.equal(readPolicySnapshot(undefined, true, null, false), null)
  assert.equal(readPolicySnapshot(undefined, false, undefined), null)
  assert.deepEqual(readPolicySnapshot(policy, false, null), policy)
  assert.deepEqual(readPolicySnapshot(off, true, policy), policy)
  assert.equal(readPolicySnapshot(off, true, null), undefined)
  assert.equal(readPolicySnapshot(off, false, policy), null)
  assert.throws(() => readPolicySnapshot({ ...policy, version: 1 }, false, null))
  assert.throws(() => readPolicySnapshot({ ...policy, status: 'off' }, false, null))
})

test('encryption failures with numeric browser error codes produce a readable journal error', async () => {
  const { syncError } = await import('../src/cloud/syncError')
  assert.match(syncError(new DOMException('', 'OperationError')), /key|encrypted/i)
  assert.equal(
    syncError(new DOMException('Browser storage is unavailable.', 'InvalidStateError')),
    'Browser storage is unavailable.',
  )
  assert.match(syncError({ code: 'permission-denied' }), /server refused/i)
})
