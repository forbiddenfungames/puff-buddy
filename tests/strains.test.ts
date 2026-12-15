import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getStrainSuggestions, loadStrainDetails, loadStrains } from '../src/strains'
import type { Session, SessionStrain, Strain } from '../src/types'

const leafly = (name: string, rating = 4): Strain => ({
  n: name,
  t: 'hybrid',
  r: rating,
  e: ['Relaxed'],
  f: ['Earthy'],
  d: '',
})

const saved = (strain: SessionStrain, startedAt = 2): Session => ({
  id: `session-${startedAt}`,
  date: '2026-09-12',
  strain,
  grams: 0.4,
  startedAt,
  endedAt: startedAt + 1,
  puffs: [],
})

test('the refreshed catalog has unique names and usable strain data', async () => {
  const all = await loadStrains()
  assert.equal(new Set(all.map(s => s.n.toLowerCase())).size, all.length)
  for (const s of all) {
    assert.ok(s.n.trim() && ['hybrid', 'indica', 'sativa'].includes(s.t), s.n)
    assert.ok(Number.isFinite(s.r) && s.r >= 0 && s.r <= 5, s.n)
    assert.ok(s.e.length <= 5, s.n)
    assert.ok(!('d' in s) && !('f' in s), 'searching should not load descriptions or flavors')
    const full = await loadStrainDetails(s.n)
    assert.deepEqual(full && [full.n, full.t, full.r, full.e], [s.n, s.t, s.r, s.e])
    assert.ok(full && full.f.length <= 3 && full.d.length <= 200, s.n)
  }
  for (const name of ['Blue Dream', 'Northern Lights #5', 'Super Boof', 'Permanent Marker']) {
    const { matches, showCustom } = getStrainSuggestions(all, [], name)
    assert.equal(matches[0]?.leafly?.n, name)
    assert.equal(showCustom, false)
  }
})

test('a saved selection can load its details by name and reuse them across changes', async () => {
  const dream = await loadStrainDetails('Blue Dream')
  assert.deepEqual(dream?.f, ['Berry', 'Blueberry', 'Sweet'])
  assert.match(dream?.d ?? '', /crossing Blueberry with Haze/)
  assert.equal(await loadStrainDetails('  BLUE-DREAM  '), dream)
  assert.equal(await loadStrainDetails('No matching catalog strain'), undefined)
})

test('shows matching saved custom strains in the first page of a broad search', () => {
  const all = Array.from({ length: 10 }, (_, i) => leafly(`Blue Strain ${i}`))
  const sessions = [
    saved({ name: 'My Blue Garden', type: 'sativa', custom: true }),
    saved({ name: 'Blue Catalog', type: 'hybrid' }, 1),
  ]
  const { matches, showCustom } = getStrainSuggestions(all, sessions, ' BLUE ')

  assert.deepEqual(matches[0].strain, { name: 'My Blue Garden', type: 'sativa', custom: true })
  assert.equal(matches.length, 11)
  assert.equal(showCustom, true)
})

test('shows a saved custom name only once and keeps its most recent selection data', () => {
  const all = [leafly('Garden Blend')]
  const sessions = [
    saved({ name: 'Garden Blend', type: 'sativa', custom: true }),
    saved({ name: 'GARDEN-BLEND', type: 'unknown', custom: true }, 1),
  ]
  const { matches, showCustom } = getStrainSuggestions(all, sessions, ' garden   blend ')

  assert.deepEqual(
    matches.map(match => match.strain),
    [{ name: 'Garden Blend', type: 'sativa', custom: true }],
  )
  assert.equal(showCustom, false)
})

test('reuses an exact custom match before the catalog has loaded', () => {
  const sessions = [saved({ name: 'Été 🌿', type: 'unknown', custom: true })]
  const { matches, showCustom } = getStrainSuggestions([], sessions, ' ÉTÉ 🌿 ')

  assert.deepEqual(
    matches.map(match => match.strain.name),
    ['Été 🌿'],
  )
  assert.equal(showCustom, false)
})

test('a non-English word in a custom name distinguishes it from a shorter Leafly name', () => {
  const all = [leafly('Blue Dream')]
  const search = getStrainSuggestions(all, [], 'Blue Dream 夜')
  assert.equal(search.showCustom, true)
  assert.deepEqual(search.matches, [])
})

test('leaves the empty picker in catalog order and keeps exact Leafly matches first when typing', () => {
  const all = [leafly('Blue Dream #2', 5), leafly('Blue Dream')]
  const sessions = [saved({ name: 'Blue Dream Homegrown', type: 'unknown', custom: true })]

  const blank = getStrainSuggestions(all, sessions, '  ')
  assert.deepEqual(
    blank.matches.map(match => match.leafly),
    all,
  )
  assert.equal(blank.showCustom, false)

  const search = getStrainSuggestions(all, sessions, 'Blue Dream')
  assert.deepEqual(
    search.matches.map(match => match.strain.name),
    ['Blue Dream', 'Blue Dream Homegrown', 'Blue Dream #2'],
  )
  assert.equal(search.showCustom, false)
})
