import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { EncryptionSetting, UnlockNotes } from '../src/components/NoteEncryption'
import { readPolicySnapshot } from '../src/cloud/useNoteEncryptionPolicy'

const noop = async () => {}
const email = 'owner@example.com'
const actions = { email, onEnable: noop, onRemember: noop, onLock: noop }

function credentialForm(html: string) {
  assert.match(html, /<form[^>]*method="post"/i)
  const fields = html.match(/<input[^>]*>/g) ?? []
  const username = fields.find(f => /autocomplete="username"/i.test(f))
  assert.ok(username)
  assert.match(username, /value="owner@example.com"/)
  assert.match(username, /name="username"/)
  assert.match(html, /type="submit"/)
  assert.match(html, /Trust this browser after sign-out/)
  assert.match(html, /same account in this browser profile/)
  assert.match(html, /shared browsers/)
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked|recovery key|PB1-/i)
  return fields.filter(f => /type="password"/.test(f))
}

test('setup identifies both new-password fields and the account for a password manager', () => {
  const html = renderToStaticMarkup(<EncryptionSetting enabled={false} busy={false} remembered={false} {...actions} />)
  const passwords = credentialForm(html)
  assert.equal(passwords.length, 2)
  for (const field of passwords) {
    assert.match(field, /autocomplete="new-password"/i)
    assert.match(field, /minlength="15"/i)
    assert.match(field, /required/)
  }
  assert.match(html, /Confirm journal password/)
  assert.match(html, /Google Password Manager/)
  assert.match(html, /Google password/i)
  assert.match(html, /note text/i)
  assert.match(html, /moods/i)
})

test('unlock offers a single current-password field and optional trust', () => {
  const html = renderToStaticMarkup(<UnlockNotes email={email} busy={false} onUnlock={noop} />)
  const passwords = credentialForm(html)
  assert.equal(passwords.length, 1)
  assert.match(passwords[0], /autocomplete="current-password"/i)
  assert.match(passwords[0], /required/)
  assert.doesNotMatch(html, /new-password/i)
})

test('an unlocked journal can trust its browser later and identifies how to remove that trust', () => {
  const current = renderToStaticMarkup(<EncryptionSetting enabled busy={false} remembered={false} {...actions} />)
  assert.match(current, />Trust this browser after sign-out<\/button>/)
  assert.match(current, />Lock this tab<\/button>/)
  assert.match(current, /shared browsers/)
  const remembered = renderToStaticMarkup(<EncryptionSetting enabled busy={false} remembered {...actions} />)
  assert.match(remembered, /role="status"[^>]*>This browser is trusted/)
  assert.match(remembered, />Lock this tab and forget this browser<\/button>/)
  assert.doesNotMatch(remembered, />Trust this browser after sign-out<\/button>|recovery key/i)
})

test('empty cache and malformed encryption settings never authorize a plaintext journal', () => {
  const policy = { version: 2 as const, salt: 'AAAAAAAAAAAAAAAAAAAAAA==', keyId: 'a'.repeat(64), status: 'ready' as const }
  assert.equal(readPolicySnapshot(undefined, true, undefined), undefined)
  assert.deepEqual(readPolicySnapshot(undefined, true, policy), policy)
  assert.equal(readPolicySnapshot(undefined, true, null), undefined)
  assert.equal(readPolicySnapshot(undefined, true, null, false), null)
  assert.equal(readPolicySnapshot(undefined, false, undefined), null)
  assert.deepEqual(readPolicySnapshot(policy, false, null), policy)
  assert.throws(() => readPolicySnapshot({ ...policy, version: 1 }, false, null))
  assert.throws(() => readPolicySnapshot({ ...policy, status: 'off' }, false, null))
})

test('encryption failures with numeric browser error codes produce a readable journal error', async () => {
  const { syncError } = await import('../src/cloud/syncError')
  assert.match(syncError(new DOMException('', 'OperationError')), /key|encrypted/i)
  assert.equal(syncError(new DOMException('Browser storage is unavailable.', 'InvalidStateError')), 'Browser storage is unavailable.')
  assert.match(syncError({ code: 'permission-denied' }), /server refused/i)
})
