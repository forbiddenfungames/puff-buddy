/**
 * Import this module before anything else in a DOM test. It installs a
 * browser-like global scope, which React reads when its modules first load.
 */
import { after } from 'node:test'
import { GlobalRegistrator } from '@happy-dom/global-registrator'

GlobalRegistrator.register({ url: 'https://puff.example.test/' })

Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  // Vite replaces these identifiers at build time.
  __APP_VERSION__: '0.0.0-test',
  __BUILD_TIME__: '2026-01-01T00:00:00.000Z',
})

after(() => GlobalRegistrator.unregister())
