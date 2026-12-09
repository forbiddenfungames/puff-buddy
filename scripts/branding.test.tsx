import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SetupScreen } from '../src/screens/SetupScreen'
import { Ember } from '../src/components/Ember'

test('only the large homepage illustration uses the colorful mascot', () => {
  const setup = renderToStaticMarkup(<SetupScreen sessions={[]} rememberDraft={false} onStart={() => {}} />)
  const [intro, form] = setup.split('</section>')
  assert.match(intro, /<img[^>]*src="\.\/mascot\.webp"[^>]*alt=""/)
  assert.equal(form.match(/src="\.\/puff-tracker\.svg"/g)?.length, 2)
  assert.doesNotMatch(form, /mascot\.webp/)
  assert.ok(readFileSync(new URL('../public/mascot.webp', import.meta.url)).length > 0)
})

test('the journal, timer and privacy page use the same local logo as both favicons', () => {
  const home = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
  const policy = readFileSync(new URL('../public/privacy.html', import.meta.url), 'utf8')
  const setup = renderToStaticMarkup(<SetupScreen sessions={[]} rememberDraft={false} onStart={() => {}} />)
  const timer = renderToStaticMarkup(<Ember n={1} startedAt={1} now={2} />)

  for (const html of [home, policy]) {
    assert.match(html, /<title>[^<]*Puff Buddy[^<]*<\/title>/)
    assert.match(html, /<link rel="icon"[^>]*href="\.\/puff-tracker\.svg"/)
    assert.match(html, /<link rel="apple-touch-icon"[^>]*href="\.\/apple-touch-icon\.png"/)
  }
  for (const html of [setup, timer, policy]) {
    assert.match(html, /<img[^>]*src="\.\/puff-tracker\.svg"[^>]*alt=""/)
  }
  for (const icon of ['puff-tracker.svg', 'apple-touch-icon.png']) {
    assert.ok(readFileSync(new URL('../public/' + icon, import.meta.url)).length > 0)
  }
})
