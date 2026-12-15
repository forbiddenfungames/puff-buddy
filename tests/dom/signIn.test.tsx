import './register'
import { calls, database, failure, google, keyStorage, person, resetCloud, settle, trustedKeys } from './fakeCloud'
import { until } from './helpers'
import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { act, render, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

mock.module(new URL('../../src/cloud/AccountTracker.tsx', import.meta.url).href, {
  defaultExport: ({ auth }: { auth: AuthState }) => (
    <main>
      <h1>Journal of {auth.user?.email}</h1>
      <button type="button" onClick={() => void auth.logout()}>
        Sign out
      </button>
    </main>
  ),
})
const { useAuth } = await import('../../src/cloud/useAuth')
const { default: App } = await import('../../src/App')
type AuthState = import('../../src/cloud/useAuth').AuthState

afterEach(resetCloud)

const guestJournal = '{"version":1,"active":null,"sessions":[]}'
const accountData = (uid: string) => [
  `puff-tracker.setup.v1.account.${uid}`,
  `puff-buddy.note-policy.${uid}`,
  `puff-tracker.v1.pending.${uid}`,
  `puff-tracker.v1.backup.${uid}`,
  `puff-buddy.offline-sessions.v1:${uid}:1`,
]
/** Fills this browser with data for a guest and two accounts. */
function fillBrowser() {
  localStorage.setItem('puff-tracker.v1', guestJournal)
  for (const uid of ['alice', 'bob']) {
    for (const key of accountData(uid)) localStorage.setItem(key, '{}')
    trustedKeys.set(uid, { keyId: uid })
  }
}
const kept = (uid: string) => accountData(uid).filter(key => localStorage.getItem(key) !== null)

async function openAuth(uid?: string) {
  if (uid) google.client.currentUser = person(uid)
  const { result } = renderHook(() => useAuth())
  await settle()
  return {
    get state() {
      return result.current
    },
    get uid() {
      return result.current.user?.uid
    },
    run: (action: (auth: AuthState) => Promise<void>) => act(() => action(result.current)),
  }
}

test('a first visit is signed out, and signing in always offers a choice of account', async () => {
  const auth = await openAuth()
  assert.equal(auth.state.loading, false)
  assert.equal(auth.uid, undefined)
  await auth.run(a => a.login())
  assert.equal(auth.uid, 'alice')
  assert.equal(auth.state.busy, false)
  assert.deepEqual(calls, ['sign in: select_account'])
})

for (const [code, message] of [
  ['auth/popup-closed-by-user', /cancelled/],
  ['auth/popup-blocked', /Allow pop-ups/],
  ['auth/network-request-failed', /connection is needed/],
] as const) {
  test(`sign-in ending with ${code} explains why and can be tried again`, async () => {
    const auth = await openAuth()
    google.popup = () => {
      throw failure(code)
    }
    await auth.run(a => a.login())
    assert.match(auth.state.error, message)
    assert.equal(auth.uid, undefined)
    assert.equal(auth.state.busy, false)

    google.popup = () => person('alice')
    await auth.run(a => a.login())
    assert.equal(auth.state.error, '')
    assert.equal(auth.uid, 'alice')
  })
}

test('a second tap while the sign-in window is open does not open another', async () => {
  const auth = await openAuth()
  await auth.run(async a => {
    await Promise.all([a.login(), a.login()])
  })
  assert.equal(calls.length, 1)
})

test('signing in or out in another tab is followed here', async t => {
  const reload = t.mock.method(window.location, 'reload', () => {})
  const auth = await openAuth()
  act(() => google.become(person('alice')))
  assert.equal(auth.uid, 'alice')
  assert.equal(reload.mock.callCount(), 0)
  act(() => google.become(null))
  assert.equal(reload.mock.callCount(), 1)
  assert.equal(auth.state.loading, true)
})

test('signing out clears the draft but keeps unsynced work, recovery copies and trust', async () => {
  fillBrowser()
  const auth = await openAuth('alice')
  await auth.run(a => a.logout())
  assert.equal(auth.uid, undefined)
  assert.deepEqual(calls, ['sign out', 'close database'])
  assert.deepEqual(kept('alice'), accountData('alice').slice(1))
  assert.ok(trustedKeys.has('alice'))
  assert.equal(localStorage.getItem('puff-tracker.v1'), guestJournal)
})

test('Forget this device clears everything of this account and nothing of anyone else', async () => {
  fillBrowser()
  const auth = await openAuth('alice')
  await auth.run(a => a.forgetDevice())
  assert.deepEqual(calls, ['sign out', 'close and clear database'])
  assert.deepEqual(kept('alice'), [])
  assert.deepEqual([...trustedKeys.keys()], ['bob'])
  assert.deepEqual(kept('bob'), accountData('bob'))
  assert.equal(localStorage.getItem('puff-tracker.v1'), guestJournal)
})

test('one failed cleanup step is reported and does not stop the others', async () => {
  for (const breakStep of [
    () => {
      database.close = async () => {
        throw new Error('in use')
      }
    },
    () => {
      keyStorage.available = false
    },
  ]) {
    fillBrowser()
    breakStep()
    const auth = await openAuth('alice')
    await auth.run(a => a.forgetDevice())
    assert.equal(auth.uid, undefined)
    assert.match(auth.state.error, /Signed out, but some browser data could not be cleared/)
    assert.deepEqual(kept('alice'), [])
    resetCloud()
  }
})

test('deleting the account verifies, erases the cloud data, then removes the login', async () => {
  fillBrowser()
  const auth = await openAuth('alice')
  await auth.run(a =>
    a.deleteAccount(async () => {
      calls.push('erase records')
      return true
    }),
  )
  assert.deepEqual(calls, ['verify alice', 'erase records', 'delete login alice', 'close and clear database'])
  assert.equal(auth.uid, undefined)
  assert.deepEqual(kept('alice'), [])
})

test('a cancelled or unfinished deletion keeps the account signed in with its data', async () => {
  fillBrowser()
  const auth = await openAuth('alice')
  google.popup = () => {
    throw failure('auth/popup-closed-by-user')
  }
  await auth.run(a =>
    a.deleteAccount(async () => {
      calls.push('erase records')
      return true
    }),
  )
  assert.deepEqual(calls, ['verify alice'], 'nothing is erased without confirmation')
  assert.match(auth.state.error, /cancelled/)

  google.popup = () => person('alice')
  await auth.run(a => a.deleteAccount(async () => false))
  assert.match(auth.state.error, /Account deletion did not finish/)
  assert.ok(!calls.includes('delete login alice'))

  google.deleteUser = async () => {
    throw new Error('server error')
  }
  await auth.run(a => a.deleteAccount(async () => true))
  assert.match(auth.state.error, /Cloud records were erased\. Retry Delete account/)
  assert.equal(auth.uid, 'alice')
  assert.deepEqual(kept('alice'), accountData('alice'))
})

test('confirming the account fails if another account took its place', async () => {
  const auth = await openAuth('alice')
  await auth.run(a => a.confirmAccount())
  google.popup = () => {
    google.client.currentUser = person('bob')
    return person('bob')
  }
  await auth.run(a => assert.rejects(a.confirmAccount(), /Your account changed/))
  await auth.run(a => assert.rejects(a.confirmAccount(), /Sign in again/))
})

test('a login that ends or changes elsewhere hides the journal and reloads', async t => {
  for (const next of [null, person('bob')]) {
    const reload = t.mock.method(window.location, 'reload', () => {})
    fillBrowser()
    const auth = await openAuth('alice')
    act(() => google.become(next))
    assert.equal(reload.mock.callCount(), 1)
    assert.equal(auth.state.loading, true, 'the old journal is not shown while reloading')
    assert.equal(localStorage.getItem(accountData('alice')[0]), null)
    reload.mock.restore()
    resetCloud()
  }
})

const warning = () => screen.queryByRole('heading', { name: 'You’re signed out' })
const openApp = async () => {
  const view = render(<App />)
  await screen.findByRole('heading', { name: /^(New session|Journal of .*)$/ })
  return view
}

test('a login that ended by itself is announced before a new session', async () => {
  const user = userEvent.setup()
  google.client.currentUser = person('alice')
  const signedIn = await openApp()
  signedIn.unmount()
  google.client.currentUser = null

  const first = await openApp()
  assert.ok(warning())
  assert.ok(screen.getByText(/New sessions stay on this device/))
  google.popup = () => {
    throw failure('auth/popup-closed-by-user')
  }
  const signIn = () => within(warning()!.closest('section')!).getByRole('button', { name: 'Sign in with Google' })
  await user.click(signIn())
  assert.ok(warning(), 'a cancelled sign-in keeps the warning')
  first.unmount()
  await openApp()
  assert.ok(warning(), 'so does a reload')

  google.popup = () => person('alice')
  await user.click(signIn())
  assert.ok(await screen.findByRole('heading', { name: 'Journal of alice@example.test' }))
})

test('the warning stays away after it is dismissed', async () => {
  const user = userEvent.setup()
  localStorage.setItem('puff-buddy.signed-in.v1', '1')
  const view = await openApp()
  await user.click(screen.getByRole('button', { name: 'Continue as guest' }))
  assert.ok(!warning())
  view.unmount()
  await openApp()
  assert.ok(!warning())
})

test('guests and people who signed out themselves see no warning', async () => {
  const user = userEvent.setup()
  const guest = await openApp()
  assert.ok(!warning())
  guest.unmount()

  google.client.currentUser = person('alice')
  const signedIn = await openApp()
  // Another tab reloads the moment the login ends, before this one has finished.
  let seenElsewhere: string | null = 'not checked'
  google.listeners.add(next => {
    if (!next) seenElsewhere = localStorage.getItem('puff-buddy.signed-in.v1')
  })
  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  assert.ok(await screen.findByRole('heading', { name: 'New session' }))
  assert.equal(seenElsewhere, null)
  assert.ok(!warning())
  signedIn.unmount()
  await openApp()
  assert.ok(!warning())
})

test('a failed account deletion still counts as signed in', async () => {
  const auth = await openAuth('alice')
  await auth.run(a => a.deleteAccount(async () => false))
  assert.equal(localStorage.getItem('puff-buddy.signed-in.v1'), '1')
})

test('the app moves between the guest journal and the account journal', async () => {
  const user = userEvent.setup()
  render(<App />)
  assert.ok(screen.getByText('Loading your account…'))
  assert.ok(await screen.findByRole('heading', { name: 'New session' }))

  await user.click(screen.getByRole('button', { name: 'Account' }))
  await user.click(screen.getByRole('button', { name: /Sign in with Google/ }))
  assert.ok(await screen.findByRole('heading', { name: 'Journal of alice@example.test' }))
  assert.ok(!screen.queryByRole('heading', { name: 'New session' }))

  await user.click(screen.getByRole('button', { name: 'Sign out' }))
  assert.ok(await screen.findByRole('heading', { name: 'New session' }))
  assert.ok(!screen.queryByText(/Journal of/))
})

test('guest entries that could not be saved are still there after signing in and out', async () => {
  const user = userEvent.setup()
  const started = 1_790_000_000_000
  localStorage.setItem(
    'puff-tracker.v1',
    JSON.stringify({
      version: 1,
      sessions: [],
      active: {
        id: 'guest',
        date: '2026-09-21',
        strain: { name: 'Garden Mix', type: 'unknown', custom: true },
        grams: 1,
        startedAt: started,
        puffs: [{ n: 1, startedAt: started, events: [] }],
      },
    }),
  )
  render(<App />)
  await screen.findByRole('heading', { name: 'Garden Mix', level: 1 })
  localStorage.setItem('puff-tracker.v1', guestJournal)
  await user.type(screen.getByRole('textbox', { name: 'Note' }), 'only in this tab')
  await user.click(screen.getByRole('button', { name: 'Add note' }))
  assert.ok(screen.getByText('Storage needs attention'))

  await user.click(screen.getByRole('button', { name: 'Account' }))
  await user.click(screen.getByRole('button', { name: /Sign in with Google/ }))
  await user.click(await screen.findByRole('button', { name: 'Sign out' }))
  await until(() => screen.queryByText('only in this tab'))
})
