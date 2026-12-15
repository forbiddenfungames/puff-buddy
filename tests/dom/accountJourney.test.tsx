import './register'
import { calls, goOffline, goOnline, google, person, policyServer, resetCloud, server, settle } from './fakeCloud'
import { until } from './helpers'
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { deriveNoteKey, generateNoteSalt } from '../../src/cloud/noteCrypto'

const { default: App } = await import('../../src/App')

afterEach(resetCloud)

test('a signed-in user records a session offline and sees it sync after reconnecting', async () => {
  const user = userEvent.setup()
  google.client.currentUser = person('alice')
  render(<App />)
  await until(() => server.subscriptions.size)
  assert.ok(screen.getByText('Loading your sessions…'))
  server.send({})
  assert.ok(!screen.queryByRole('region', { name: 'Sync status' }), 'a synced journal shows no status')

  goOffline()
  await user.type(screen.getByRole('combobox', { name: 'Strain' }), 'Garden Mix')
  await user.click(await screen.findByRole('option', { name: /as a custom strain/ }))
  await user.type(screen.getByLabelText('Total grams'), '1')
  await user.click(screen.getByRole('button', { name: /Log first puff/ }))
  assert.ok(await screen.findByRole('heading', { name: 'Garden Mix', level: 1 }))
  assert.ok(screen.getByText('Pending sync'))
  assert.ok(screen.getByText(/Session saved on this device/))
  assert.equal(localStorage.getItem('puff-tracker.v1'), null, 'account sessions never reach guest storage')

  await goOnline()
  server.write('reconcileOfflineSession').resolve('active')
  await settle()
  assert.ok(!screen.queryByText('Pending sync'))
  assert.ok(screen.getByRole('heading', { name: 'Garden Mix', level: 1 }))
})

test('an encrypted journal loads nothing until it is unlocked, then reads with that key', async () => {
  const user = userEvent.setup()
  const salt = generateNoteSalt()
  const key = await deriveNoteKey('alice', 'correct horse battery staple', salt)
  google.client.currentUser = person('alice')
  policyServer.data = { version: 2, keyId: key.keyId, salt, status: 'ready' }
  render(<App />)
  await user.type(await screen.findByLabelText('Journal password'), 'correct horse battery staple')
  assert.equal(server.subscriptions.size, 0)
  await user.click(screen.getByRole('button', { name: 'Unlock' }))

  await until(() => server.subscriptions.size)
  assert.ok(server.keys.length > 0 && server.keys.every(used => used?.keyId === key.keyId))
})

test('an account is deleted from Settings only after its records are erased', async () => {
  const user = userEvent.setup()
  google.client.currentUser = person('alice')
  history.replaceState(null, '', '/#/settings')
  render(<App />)
  await until(() => server.subscriptions.size)
  server.send({})
  await user.click(screen.getByRole('button', { name: 'Delete account' }))
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete account' }))
  await until(() => calls.includes('eraseAccountData'))
  assert.deepEqual(calls, ['verify alice', 'eraseAccountData'])

  server.write('eraseAccountData').resolve()
  await until(() => screen.queryByText('Device only'), 'The guest journal')
  assert.deepEqual(calls.slice(2), ['delete login alice', 'close and clear database'])
})
