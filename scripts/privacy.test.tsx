import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as device from '../src/useStore'
import * as drafts from '../src/setupDraft'
import type { CloudState } from '../src/cloud/useCloudStore'
import { SyncBar } from '../src/components/SyncBar'
import { SessionDetail } from '../src/screens/SessionDetail'
import type { Store } from '../src/types'
import type { AuthState } from '../src/cloud/useAuth'

test('the public overview explains the journal and links to it without running the app', () => {
  const about = readFileSync(new URL('../public/about.html', import.meta.url), 'utf8')
  const home = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const policy = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8')
  assert.doesNotMatch(about, /<script\b|<form\b|http-equiv=["']refresh/i)
  assert.match(about, /Puff Buddy/)
  assert.match(about, /cannabis journal/i)
  assert.match(about, /No account required/i)
  assert.match(about, /Google sign-in is optional/i)
  assert.match(about, /Firebase/)
  assert.match(about, /<a\b[^>]*href="\.\/"[^>]*>Open journal/)
  for (const html of [home, policy]) {
    assert.match(html, /<a\b[^>]*href="\.\/about\.html"[^>]*>About Puff Buddy<\/a>/)
  }
})

test('the policy describes Google data access, recipients, protection and retention', () => {
  const html = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8')
  assert.match(html, /email address/i)
  assert.match(html, /profile picture/i)
  assert.match(html, /Firebase Authentication/)
  assert.match(html, /encrypt[^.]*HTTPS/i)
  assert.match(html, /at rest/i)
  assert.match(html, /180 days/)
  assert.match(html, /ID marker remains indefinitely/)
  assert.match(html, /https:\/\/myaccount\.google\.com\/connections/)
})

test('the public policy is a standalone page with data controls and a contact address', () => {
  const html = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8')
  assert.match(html, /<h1[^>]*>Privacy Policy<\/h1>/i)
  assert.match(html, /Puff Buddy/)
  assert.match(html, /Google sign-in/i)
  assert.match(html, /Delete account/)
  assert.match(html, /href="mailto:forbiddenfungames@gmail\.com"/)
  assert.match(html, /href="\.\/"/)
  assert.doesNotMatch(html, /<script\b|http-equiv=["']refresh/i)
})

test('the journal, overview and Google sign-in link directly to the same policy on both hosts', () => {
  const home = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const about = readFileSync(new URL('../public/about.html', import.meta.url), 'utf8')
  const panel = renderToStaticMarkup(<SyncBar auth={{ configured: true } as AuthState} />)
  for (const html of [home, panel, about]) {
    const link = html.match(/<a\b[^>]*href="([^"]+)"[^>]*>Privacy Policy<\/a>/i)
    assert.ok(link, 'Missing public Privacy Policy link')
    for (const base of ['/', '/puff-tracker/']) {
      const location = new URL(link[1], 'https://example.test' + base + '#/session')
      assert.equal(location.href, 'https://example.test' + base + 'privacy.html')
    }
    // Opening the policy must keep any pending journal changes in the current tab.
    if (html !== about) {
      assert.match(link[0], /target="_blank"/)
      assert.match(link[0], /rel="noopener noreferrer"/)
    }
  }
})

const memory = new Map<string, string>()
const session = { id: 'guest', date: '2026-10-10', startedAt: 1, endedAt: 2, grams: 1, strain: { name: 'Test', type: 'hybrid' as const }, puffs: [] }
const store: Store = { version: 1, active: null, sessions: [session] }
beforeEach(() => {
  memory.clear()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => memory.set(key, value),
    removeItem: (key: string) => memory.delete(key),
    key: (i: number) => [...memory.keys()][i], get length() { return memory.size },
  } })
})

test('failed saves are detectable and the old record is preserved', () => {
  localStorage.setItem('puff-tracker.v1', JSON.stringify(store))
  localStorage.setItem = () => { throw new Error('full') }
  assert.equal(device.saveStore({ ...store, sessions: [] }), false)
  assert.deepEqual(device.loadStore(), store)
})

test('a stale guest tab cannot put a cleared or claimed session back in storage', () => {
  localStorage.setItem('puff-tracker.v1', JSON.stringify(store))
  const old = localStorage.getItem('puff-tracker.v1')
  localStorage.removeItem('puff-tracker.v1')
  assert.equal(device.saveStore(store, old), false)
  assert.equal(localStorage.getItem('puff-tracker.v1'), null)
})

test('an unreadable local journal is not replaced with the empty fallback', () => {
  localStorage.setItem('puff-tracker.v1', '{truncated')
  const result = device.readGuest()
  assert.ok(result.error)
  assert.equal(localStorage.getItem('puff-tracker.v1'), '{truncated')
})

test('guest clearing deletes its drafts and sessions without touching other accounts or other apps', () => {
  drafts.saveSetupDraft({query:'guest query'})
  drafts.saveSetupDraft({query:'account query'}, 'alice')
  device.saveStore(store)
  localStorage.setItem('other-site', 'unrelated')
  device.clearGuest()
  assert.equal(drafts.loadSetupDraft().query,null)
  assert.deepEqual(device.loadStore().sessions,[])
  assert.equal(drafts.loadSetupDraft('alice').query,'account query')
  assert.equal(localStorage.getItem('other-site'),'unrelated')
})

test('guest warning prevents account handoff and offers an emergency export', () => {
  const html = renderToStaticMarkup(<SyncBar auth={{ configured: true } as AuthState} saveError="Storage full" onBackup={() => {}} />)
  assert.match(html, /role="alert".*Storage full/)
  assert.match(html, /<button[^>]+disabled[^>]*>Sign in with Google/)
  assert.match(html, /Download backup/)
})

test('a guest read error permits login for recovery before any new edits', () => {
  const html = renderToStaticMarkup(<SyncBar auth={{ configured: true } as AuthState} saveError="Storage full" unsaved={false} />)
  assert.match(html, /role="alert".*Storage full/)
  assert.match(html, /<button(?![^>]*disabled)[^>]*>Sign in with Google/)
})

test('new identifiers in URLs and deletion markers use 128 random bits without a timestamp', () => {
  const ids = Array.from({ length: 100 }, device.uid)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^[0-9a-f]{32}$/)
})

test('Firebase project overrides are all-or-nothing', async () => {
  const { resolveProject, projectConfig } = await import('../src/cloud/project')
  assert.deepEqual(resolveProject({}), projectConfig)
  assert.deepEqual(resolveProject({ apiKey: '  ' }), projectConfig)
  assert.equal(resolveProject({ projectId: 'staging' }), null)
  assert.equal(resolveProject({ apiKey: 'other', authDomain: 'other.test', appId: 'a', projectId: ' ' }), null)
  const staging = { apiKey: 'example', authDomain: 'staging.test', appId: 'abc', projectId: 'staging' }
  assert.deepEqual(resolveProject({ ...staging, projectId: ' staging ' }), staging)
})

test('finishing a session with storage unavailable does not claim success', () => {
  const html = renderToStaticMarkup(<SessionDetail session={session} justFinished saveState="failed" editing={false} canResume={false}
    onDelete={()=>{}} onEdit={()=>{}} onCloseEdit={()=>{}} onBack={()=>{}} onNew={()=>{}} onResume={()=>false} onSave={()=>false} />)
  assert.doesNotMatch(html, /Session saved/)
})

test('persistent cache is opt-in before login and guest upload is explained', () => {
  const html = renderToStaticMarkup(<SyncBar auth={{ configured: true } as AuthState} />)
  assert.match(html, /type="checkbox"/)
  assert.doesNotMatch(html, /checked=""/)
  assert.match(html, /Settings/)
})

test('deleting an account requires fresh proof and a complete wipe before Auth deletion', async () => {
  const { eraseWithReauthentication } = await import('../src/cloud/accountPrivacy')
  const steps: string[] = []
  const flow = {
    verify: async () => { steps.push('verify') },
    sameUser: () => true,
    erase: async () => { steps.push('erase'); return true },
    removeLogin: async () => { steps.push('remove') },
  }
  await assert.rejects(eraseWithReauthentication({ ...flow, verify: async () => { throw Error('cancel') } }))
  assert.deepEqual(steps, [])
  await assert.rejects(eraseWithReauthentication({ ...flow, sameUser: () => false }))
  assert.deepEqual(steps, ['verify'])
  steps.length = 0
  await assert.rejects(eraseWithReauthentication({ ...flow, erase: async () => false }))
  assert.deepEqual(steps, ['verify'])
  steps.length = 0
  await eraseWithReauthentication(flow)
  assert.deepEqual(steps, ['verify','erase','remove'])
})

test('temporary cache preference defaults to off, is account-specific and can be revoked', async () => {
  const { trustDevice, trustedDevice } = await import('../src/cloud/accountPrivacy')
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: localStorage })
  assert.equal(trustedDevice('alice'),false)
  trustDevice('alice',true)
  assert.equal(trustedDevice('alice'),true)
  assert.equal(trustedDevice('bob'),false)
  trustDevice('alice',false)
  assert.equal(trustedDevice('alice'),false)
})

test('a sync outage does not block exporting the cache or forgetting the device', async () => {
  const { SettingsScreen } = await import('../src/screens/SettingsScreen')
  const html = renderToStaticMarkup(<SettingsScreen store={store} busy synced
    onImport={() => { throw Error('unavailable') }}
    privacy={{ account: { email:'test@example.com', trusted:false, pending:false, forget:async()=>{}, erase:async()=>{} } }} />)
  assert.doesNotMatch(html, /<fieldset[^>]*disabled[^>]*>[\s\S]*Export backup/)
  assert.match(html, /<button(?![^>]*disabled)[^>]*>Forget this device/)
  assert.match(html, /<button[^>]*disabled[^>]*>Import backup/)
})

test('Settings waits for account history before offering a complete journal export', async () => {
  const { SettingsScreen } = await import('../src/screens/SettingsScreen')
  const render = (dataState: 'loading' | 'cached') => renderToStaticMarkup(<SettingsScreen
    store={store} busy synced dataState={dataState} onImport={() => { throw Error('unavailable') }}
    privacy={{ account: { email:'test@example.com', trusted:false, pending:false, forget:async()=>{}, erase:async()=>{} } }} />)
  const loading = render('loading')
  assert.match(loading, /<fieldset[^>]*disabled[^>]*>[\s\S]*Export backup/)
  assert.doesNotMatch(loading, /Your account has/)
  assert.match(loading, /<button(?![^>]*disabled)[^>]*>Forget this device/)
  const cached = render('cached')
  assert.match(cached, /exports? include only/i)
  assert.doesNotMatch(cached, /Your account has/)
  assert.doesNotMatch(cached, /<fieldset[^>]*disabled[^>]*>[\s\S]*Export backup/)
})

test('a failed listener can be retried while a saved edit awaits its acknowledgement', () => {
  const bar = (loadFailed: boolean) => renderToStaticMarkup(<SyncBar auth={{} as AuthState}
    cloud={{ error: 'Connection failed', pending: true, loadFailed } as CloudState} />)
  assert.match(bar(true), /<button(?![^>]*disabled)[^>]*>Retry sync/)
  assert.match(bar(false), /<button[^>]*disabled[^>]*>Retry sync/)
})

test('Settings exposes import and privacy before an account requests export data', async () => {
  const { SettingsScreen } = await import('../src/screens/SettingsScreen')
  const html = renderToStaticMarkup(<SettingsScreen store={store} busy={false} synced
    onRequestJournal={() => {}} onImport={() => { throw Error('unavailable') }}
    privacy={{ account: { email:'test@example.com', trusted:false, pending:false, forget:async()=>{}, erase:async()=>{} } }} />)
  assert.match(html, /Prepare export/)
  assert.doesNotMatch(html, /Your account has|Export backup \(JSON\)/)
  assert.match(html, /<button(?![^>]*disabled)[^>]*>Import backup/)
  assert.match(html, /<button(?![^>]*disabled)[^>]*>Forget this device/)
})
