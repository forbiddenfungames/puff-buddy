import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { contentSecurityPolicy } from '../tools/content-security-policy'

const authDomain = 'journal.firebaseapp.com'
const sources = (policy: string) =>
  new Map(
    policy.split('; ').map(directive => {
      const [name, ...allowed] = directive.split(' ')
      return [name, allowed] as const
    }),
  )

test('the journal page never allows inline code, eval or whole-web sources', () => {
  const full = { authDomain, measurementId: 'G-TEST', countsUrl: 'https://counts.example/count', appCheckKey: 'key' }
  for (const services of [{ authDomain }, full]) {
    const policy = sources(contentSecurityPolicy(services))
    assert.deepEqual(policy.get('default-src'), ["'none'"])
    assert.deepEqual(policy.get('form-action'), ["'none'"])
    assert.deepEqual(policy.get('style-src'), ["'self'"])
    for (const source of [...policy.values()].flat())
      assert.doesNotMatch(source, /unsafe|^\*$|^https?:$|^data:|^http:/, source)
    for (const source of policy.get('script-src')!)
      assert.match(source, /^'self'$|^https:\/\/[a-z.]+\/.+\/$/, 'other hosts may only serve scripts from one folder')
  }
})

test('optional services are allowed only in builds that use them', () => {
  const plain = contentSecurityPolicy({ authDomain, measurementId: '', countsUrl: '', appCheckKey: undefined })
  assert.doesNotMatch(plain, /analytics|tagmanager|recaptcha|appcheck|counts/)
  assert.deepEqual(sources(plain).get('frame-src'), ['https://' + authDomain])
  assert.match(contentSecurityPolicy({ authDomain, measurementId: 'G-TEST' }), /googletagmanager\.com\/gtag\//)
  assert.match(contentSecurityPolicy({ authDomain, appCheckKey: 'key' }), /content-firebaseappcheck/)
  const counted = sources(contentSecurityPolicy({ authDomain, countsUrl: 'https://counts.example/count' }))
  assert.ok(counted.get('connect-src')!.includes('https://counts.example'))
})

test('the public pages run no scripts and load nothing from elsewhere', () => {
  for (const name of ['about', 'privacy']) {
    const html = readFileSync(new URL(`../public/${name}.html`, import.meta.url), 'utf8')
    const policy = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]
    assert.ok(policy, name + ' has no policy')
    assert.deepEqual(sources(policy).get('default-src'), ["'none'"])
    assert.ok(!sources(policy).has('script-src'))
    assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<link'), 'the policy comes first')
    assert.doesNotMatch(html, /<script|\son[a-z]+=/i)
  }
})
