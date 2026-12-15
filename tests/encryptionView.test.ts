import assert from 'node:assert/strict'
import { test } from 'node:test'
import { encryptionView } from '../src/cloud/encryptionView'

type State = Parameters<typeof encryptionView>[0]

const idle: State = {
  policy: { status: 'ready' },
  policyFailed: false,
  hasKey: false,
  unlocked: false,
  trustChecked: true,
  work: null,
  decrypted: false,
  failed: false,
  online: true,
}
const view = (changes: Partial<State>) => encryptionView({ ...idle, ...changes })
const unlocked = { hasKey: true, unlocked: true }

/** Every combination of inputs that can occur. */
function* everyState(): Generator<State> {
  const flags = [false, true]
  const policies = [undefined, null, ...(['migrating', 'ready', 'decrypting'] as const).map(status => ({ status }))]
  for (const policy of policies)
    for (const work of [null, 'encrypt', 'decrypt', 'unlock', 'lock'] as const)
      for (const hasKey of flags)
        for (const fits of policy && hasKey ? flags : [false])
          for (const decrypted of fits ? flags : [false])
            for (const policyFailed of flags)
              for (const trustChecked of flags)
                for (const failed of flags)
                  for (const online of flags)
                    yield {
                      policy,
                      work,
                      hasKey,
                      unlocked: fits,
                      decrypted,
                      policyFailed,
                      trustChecked,
                      failed,
                      online,
                    }
}

test('the journal opens only for a confirmed setting that this tab can read', () => {
  let opened = 0
  for (const state of everyState()) {
    if (encryptionView(state) !== 'journal') continue
    opened++
    const description = JSON.stringify(state)
    assert.ok(!state.work && !state.policyFailed && !state.decrypted, description)
    assert.ok(state.policy === null ? !state.hasKey : state.policy?.status === 'ready' && state.unlocked, description)
  }
  assert.ok(opened > 0)
})

test('each state shows its own step', () => {
  assert.equal(view({ policy: null }), 'journal')
  assert.equal(view(unlocked), 'journal')
  assert.equal(view({}), 'locked')
  assert.equal(view({ trustChecked: false }), 'checking')
  assert.equal(view({ policy: undefined }), 'checking')
  assert.equal(view({ policy: null, hasKey: true }), 'checking')
  assert.equal(view({ policyFailed: true }), 'policy-error')
  assert.equal(view({ ...unlocked, decrypted: true }), 'finishing-decryption')
  assert.equal(view({ ...unlocked, policy: { status: 'decrypting' } }), 'resume-decryption')
  assert.equal(view({ ...unlocked, policy: { status: 'migrating' } }), 'encrypting')
  assert.equal(view({ ...unlocked, policy: { status: 'migrating' }, failed: true }), 'resume-encryption')
  assert.equal(view({ ...unlocked, policy: { status: 'migrating' }, online: false }), 'resume-encryption')
})

test('the password form stays open while the password is checked', () => {
  assert.equal(view({ work: 'unlock' }), 'locked')
  assert.equal(view({ ...unlocked, work: 'unlock' }), 'working')
  assert.equal(view({ work: 'lock' }), 'working')
})
