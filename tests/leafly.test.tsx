import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LeaflyLink } from '../src/components/LeaflyLink'
import { LiveScreen } from '../src/screens/LiveScreen'
import type { SessionStrain } from '../src/types'

const renderLink = (strain: SessionStrain) => renderToStaticMarkup(createElement(LeaflyLink, { strain }))
const href = (html: string) => html.match(/href="([^"]+)"/)?.[1]

test('Live session shows a separate Leafly link beside the active strain heading', () => {
  const startedAt = Date.now()
  const noop = () => {}
  const html = renderToStaticMarkup(
    createElement(LiveScreen, {
      session: {
        id: 'live',
        date: '2026-12-08',
        strain: { name: 'GG4', type: 'hybrid' },
        grams: 1,
        startedAt,
        puffs: [{ n: 1, startedAt, events: [] }],
      },
      onOpenDialog: noop,
      onCloseDialog: noop,
      onMood: noop,
      onNote: noop,
      onRemove: noop,
      onAnother: noop,
      onDone: () => true,
      onDiscardPuff: () => true,
    }),
  )
  const header = html.split('</header>')[0]
  assert.match(header, /GG4<\/h1><a\b[^>]*aria-label="Open in Leafly"/)
  assert.equal(href(header), 'https://www.leafly.com/strains/original-glue')
})

test('links a catalog strain to its Leafly page without sharing the referrer', () => {
  const html = renderLink({ name: 'Blue Dream', type: 'hybrid' })
  assert.match(html, /^<a\b/)
  assert.equal(href(html), 'https://www.leafly.com/strains/blue-dream')
  assert.match(html, /target="_blank"/)
  assert.match(html, /rel="noopener noreferrer"/)
  assert.match(html, /referrerPolicy="no-referrer"/i)
  assert.match(html, /aria-label="Open in Leafly"/)
  assert.match(html, /title="Open in Leafly"/)
  assert.match(html, /<svg aria-hidden="true"/)
  assert.equal(html.replace(/<[^>]*>/g, '').trim(), '')
})

test('restores Leafly slugs with numbered variants or strain crosses', () => {
  const northernLights = renderLink({ name: 'Northern Lights #5', type: 'indica' })
  assert.equal(href(northernLights), 'https://www.leafly.com/strains/northern-lights--5')

  const chemdawg = renderLink({ name: 'Chemdawg 4 × Alien OG Kush', type: 'hybrid' })
  assert.equal(href(chemdawg), 'https://www.leafly.com/strains/chemdawg-4-x-alien-og-kush')
})

test('uses the catalog slug when the Leafly page differs from the display name', () => {
  assert.equal(href(renderLink({ name: 'GG4', type: 'hybrid' })), 'https://www.leafly.com/strains/original-glue')
  assert.equal(
    href(renderLink({ name: 'Gush Mints', type: 'hybrid' })),
    'https://www.leafly.com/strains/gush-mints_jjxwupg0jdi',
  )
  assert.equal(href(renderLink({ name: 'GG4', type: 'hybrid', custom: true })), 'https://www.leafly.com/search?q=GG4')
})

test('encodes a custom or unusable name as a query on Leafly', () => {
  const custom = renderLink({ name: 'Blue Dream', type: 'hybrid', custom: true })
  assert.equal(href(custom), 'https://www.leafly.com/search?q=Blue+Dream')

  const legacyCustom = renderLink({ name: 'Some strain', type: 'unknown' })
  assert.equal(href(legacyCustom), 'https://www.leafly.com/search?q=Some+strain')

  const malformed = renderLink({ name: '../other & Buds #1', type: 'indica' })
  assert.equal(href(malformed), 'https://www.leafly.com/search?q=..%2Fother+%26+Buds+%231')
})

test('opens the strain directory when the name is blank', () => {
  const blank = renderLink({ name: '  ', type: 'unknown' })
  assert.equal(href(blank), 'https://www.leafly.com/strains')
})
