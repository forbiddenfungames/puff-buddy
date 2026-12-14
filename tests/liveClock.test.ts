import assert from 'node:assert/strict'
import { test } from 'node:test'
import { watchElapsedTime } from '../src/useElapsedTime'

test('clock ticks on elapsed boundaries, pauses in the background, and catches up on return', t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 2100 })
  const visibility = Object.assign(new EventTarget(), { hidden: false })
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', { configurable: true, value: visibility })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original)
    else Reflect.deleteProperty(globalThis, 'document')
  })
  const ticks: number[] = []
  const stop = watchElapsedTime(1500, 1000, () => ticks.push(Date.now()))
  t.mock.timers.tick(399)
  assert.deepEqual(ticks, [])
  t.mock.timers.tick(1)
  assert.deepEqual(ticks, [2500])
  visibility.hidden = true
  visibility.dispatchEvent(new Event('visibilitychange'))
  t.mock.timers.tick(3400)
  assert.deepEqual(ticks, [2500])
  visibility.hidden = false
  visibility.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(ticks, [2500, 5900])
  t.mock.timers.tick(600)
  assert.deepEqual(ticks, [2500, 5900, 6500])
  stop()
  visibility.dispatchEvent(new Event('visibilitychange'))
  t.mock.timers.tick(1000)
  assert.deepEqual(ticks, [2500, 5900, 6500])
})
