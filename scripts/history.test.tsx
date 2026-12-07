import assert from 'node:assert/strict'
import { test } from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HistoryScreen } from '../src/screens/HistoryScreen'
import { SessionDetail } from '../src/screens/SessionDetail'
import type { Session } from '../src/types'

const session: Session = {
  id: 'saved', date: '2026-12-07', strain: { name: 'Blue Dream', type: 'hybrid' }, grams: 1,
  startedAt: 1000, endedAt: 600000,
  puffs: [
    { n: 1, startedAt: 1000, endedAt: 180000, events: [
      { id: 'a', kind: 'note', at: 2000, text: 'First note\nsecond line' },
      { id: 'b', kind: 'mood', at: 3000, emoji: '😄', label: 'Happy' },
      { id: 'c', kind: 'note', at: 90000, text: 'Second note' },
      { id: 'd', kind: 'mood', at: 92000, emoji: '😌', label: 'Relaxed' },
    ] },
    { n: 4, startedAt: 180000, endedAt: 600000, events: [
      { id: 'e', kind: 'mood', at: 181000, emoji: '😄', label: 'Happy' },
      { id: 'f', kind: 'mood', at: 182000, emoji: '🎯', label: 'Focused' },
      { id: 'g', kind: 'mood', at: 183000, emoji: '🎨', label: 'Creative' },
      { id: 'h', kind: 'mood', at: 184000, emoji: '😴', label: 'Sleepy', groupId: 'popup' },
      { id: 'i', kind: 'note', at: 184000, text: 'Popup note', groupId: 'popup' },
      { id: 'j', kind: 'note', at: 184000, text: 'Last note' },
    ] },
  ],
}

function history(sessions = [session], active: Session | null = null, query = '') {
  return renderToStaticMarkup(<HistoryScreen store={{ version: 1, sessions, active }}
    query={query} onQueryChange={() => {}}
    onOpenActive={() => {}} onEdit={() => {}} />)
}

function detail(editing: boolean, canResume = true, justFinished = false, input = session) {
  return renderToStaticMarkup(<SessionDetail session={input} editing={editing} canResume={canResume}
    justFinished={justFinished} onBack={() => {}} onNew={() => {}} onEdit={() => {}} onCloseEdit={() => {}}
    onSave={() => true} onDelete={() => {}} onResume={() => true} />)
}

test('a card lists each note separately in timestamp order, retaining line breaks and ties', () => {
  const input = structuredClone(session)
  input.puffs[0].events.reverse()
  const original = structuredClone(input)
  const html = history([input])
  const rows = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map(match => match[1])
  assert.equal(rows.length, 4)
  for (const [index, text] of ['First note\nsecond line', 'Second note', 'Popup note', 'Last note'].entries()) {
    assert.ok(rows[index].includes(text))
  }
  assert.match(detail(false, true, false, input), /First note[\s\S]*Second note[\s\S]*Popup note/)
  assert.deepEqual(input, original)
})

test('imported notes remain readable with repeated IDs across puffs or out-of-range timestamps', () => {
  const input = structuredClone(session)
  input.puffs[1].events.push({ kind: 'note', id: 'a', at: 8640000000000001, text: 'Recovered note' })
  for (const html of [history([input]), detail(false, true, false, input)]) {
    assert.match(html, /First note[\s\S]*Recovered note/)
    assert.doesNotMatch(html, /NaN|Invalid Date/)
  }
})

test('saved and active card titles remain plain selectable text, including highlighted matches', () => {
  const active = { ...session, id: 'active', endedAt: undefined }
  for (const html of [history([session], null, 'blue'), history([], active, 'blue')]) {
    assert.match(html, /<h2 class="card-strain"><mark>Blue<\/mark> Dream<\/h2>/)
    assert.doesNotMatch(html, /card-open|<article[^>]*role="button"/)
  }
})

test('saved cards show mood totals, puff counts, Leafly and adjacent Share and Edit icons', () => {
  const html = history()
  assert.match(html, /😄[^😌]*Happy[^😌]*×2/)
  assert.match(html, /😴.*Sleepy/)
  assert.match(html, /2 puffs/)
  assert.doesNotMatch(html, /class="tally"|Resume session|Delete session|Delete permanently/)
  const edit = html.match(/<button\b[^>]*aria-label="Edit session"[^>]*>[\s\S]*?<\/button>/)?.[0]
  assert.ok(edit)
  assert.match(edit, /title="Edit session"/)
  assert.match(edit, /<svg aria-hidden="true"/)
  assert.equal(edit.replace(/<[^>]*>/g, '').trim(), '')
  const share = html.match(/<button\b[^>]*aria-label="Share session"[^>]*>[\s\S]*?<\/button>/)?.[0]
  assert.ok(share)
  assert.match(share, /title="Share session"/)
  assert.match(share, /aria-haspopup="dialog"/)
  assert.match(share, /<svg aria-hidden="true"/)
  assert.equal(share.replace(/<[^>]*>/g, '').trim(), '')
  assert.ok(html.includes(share + edit))
  assert.doesNotMatch(html, /<dialog/)
  assert.match(html, /Open in Leafly/)
  assert.doesNotMatch(html, /<button\b(?:(?!<\/button>)[\s\S])*<a\s/)
})

test('saved cards show start, end and total duration together above the title, including overnight sessions', () => {
  const startedAt = new Date(2026, 11, 7, 23, 45).getTime()
  const saved = { ...session, startedAt, endedAt: startedAt + 80 * 60_000, puffs: [] }
  const html = history([saved])
  const text = html.replace(/<[^>]+>/g, '')
  assert.match(text, /23:45 - 01:05 · 1h 20m.*Blue Dream/)
  assert.equal(text.match(/1h 20m/g)?.length, 1)
  const filtered = history([saved], null, '01:05 20m')
  assert.match(filtered, /23:45 - <mark>01:05<\/mark>.*1h <mark>20m<\/mark>.*Blue Dream/)
  assert.equal(filtered.match(/<mark>01:05<\/mark>/g)?.length, 1)
  const active = history([], { ...saved, endedAt: undefined })
  assert.match(active, /Started .*23:45/)
  assert.doesNotMatch(active, /23:45\s*[-–]|01:05|1h 20m/)
})

test('the active card keeps its live shortcut and empty sessions omit notes and moods', () => {
  const active = { ...session, id: 'active', endedAt: undefined, puffs: [session.puffs[0]] }
  const html = history([], active)
  assert.match(html, /<button[^>]*>Back to active session/)
  assert.match(html, /1 puff so far/)
  assert.match(html, /Open in Leafly/)
  assert.match(html, /First note/)
  assert.doesNotMatch(html, /class="tally"|Edit session|Share session/)
  const empty = history([{ ...session, puffs: [] }])
  assert.match(empty, /0 puffs/)
  assert.doesNotMatch(empty, /<ol|effect-tag/)
})

test('saved and just-finished details read oldest first and keep management actions in Edit', () => {
  for (const html of [detail(false), detail(false, true, true)]) {
    assert.match(html, />Edit session<\/button>/)
    assert.doesNotMatch(html, /Resume|Delete session|class="tally"/)
    assert.match(html, /Open in Leafly/)
    assert.ok(html.indexOf('Puff 1') < html.indexOf('Puff 2'))
    assert.match(html, /First note[\s\S]*Second note[\s\S]*Popup note[\s\S]*Last note/)
  }
})

test('edit exposes resume and confirmed deletion, preserving the active-session guard', () => {
  const html = detail(true)
  assert.match(html, /<button[^>]*>Resume session<\/button>/)
  assert.match(html, />Delete session<\/button>/)
  assert.match(html, /Delete permanently/)
  assert.match(html, /Delete puff 2/)
  assert.doesNotMatch(html, /class="tally"/)
  const blocked = detail(true, false)
  assert.match(blocked, /<button[^>]*disabled[^>]*>Resume session<\/button>/)
  assert.match(blocked, /Finish the active session/)
})

test('History searches across fields, filters the active card and updates totals', () => {
  const other: Session = { ...session, id: 'other', strain: { name: 'Other strain', type: 'indica' }, puffs: [] }
  const active = { ...other, id: 'active', endedAt: undefined, strain: { ...other.strain, name: 'My live strain' } }
  const html = history([other, session], active, 'blue SLEEPY popup')
  assert.match(html, /type="search"/)
  assert.match(html, /Clear search/)
  assert.match(html, /<mark>Blue<\/mark> Dream/)
  assert.match(html, /<mark>Sleepy<\/mark>/)
  assert.match(html, /<mark>Popup<\/mark> note/)
  assert.match(html, /1 session · 2 puffs · 1 g/)
  assert.doesNotMatch(html, /Other strain|My live strain/)
  const liveOnly = history([other, session], active, 'my live')
  assert.match(liveOnly.replaceAll(/<\/?mark>/g, ''), /My live strain/)
  assert.doesNotMatch(liveOnly, /Blue Dream|Other strain|Room to grow|No matching sessions/)
  const none = history([session], active, 'unrelated')
  assert.match(none, /No matching sessions/)
  assert.doesNotMatch(none, /Blue Dream|My live strain|Room to grow/)
  assert.match(history([other, session], active, '   '), /My live strain.*Other strain.*Blue Dream/)
})

test('History places an interactive session timeline under the strain, including notes and moods', () => {
  const html = history()
  assert.match(html, /Blue Dream[\s\S]*Session timeline[\s\S]*Session notes/)
  assert.match(html, /aria-label="Puff 2 · /)
  assert.match(html, /aria-label="Happy · Puff 1 · /)
  assert.equal((html.match(/aria-label="Note · Puff /g) ?? []).length, 2)
  assert.match(html, /aria-label="Note ×2 · Puff 2 · /)
  assert.doesNotMatch(history([{ ...session, puffs: [] }]), /Session timeline/)
})

test('a blank search leaves no highlights, while every matching result field is marked', () => {
  assert.doesNotMatch(history(), /<mark>/)
  const html = history([session], null, 'note 2 puffs 1g 😄')
  assert.match(html, /<mark>2 puffs<\/mark>/)
  assert.match(html, /<mark>1 g<\/mark>/)
  assert.match(html, /<mark>😄<\/mark>/)
  assert.equal((html.match(/<mark>note<\/mark>/g) ?? []).length, 4)
})

test('timeline moods share the existing tone palette and repeated icons have counts', () => {
  const input = structuredClone(session)
  input.puffs[0].events.push(
    { kind: 'mood', id: 'm1', at: 3500, emoji: '😄', label: 'Happy' },
    { kind: 'mood', id: 'm2', at: 4000, emoji: '😄', label: 'Happy' },
    { kind: 'mood', id: 'm3', at: 4100, emoji: '😰', label: 'Anxious' },
  )
  const html = history([input])
  const timeline = html.slice(html.indexOf('Session timeline'), html.indexOf('class="chips"'))
  assert.match(timeline, /effect-positive/)
  assert.match(timeline, /effect-negative/)
  assert.match(timeline, /aria-label="Happy ×3 · Puff 1 · /)
  assert.match(timeline, />×3<\//)
  assert.match(timeline, />×2<\//)
  assert.doesNotMatch(timeline, />×1<\//)
})

test('structured searches match punctuation and either grams spelling inside a note', () => {
  const input = structuredClone(session)
  input.grams = 0.8
  input.puffs[0].events.push({ id: 'extra', at: 5000, kind: 'note', text: 'Tried 1g, then 0.1 g. Total 1 g.' })
  for (const query of ['1 g', '1g']) {
    assert.match(history([input], null, query), /Tried <mark>1g<\/mark>, then 0.1 g\. Total <mark>1 g<\/mark>\./)
  }
})

test('saved and active History cards show the New Session type chip below the name', () => {
  for (const [type, label] of [['indica', 'Indica'], ['sativa', 'Sativa'], ['hybrid', 'Hybrid'], ['unknown', 'Custom']] as const) {
    const input = { ...session, strain: { name: 'Sample', type } }
    for (const html of [history([input]), history([], { ...input, endedAt: undefined })]) {
      assert.doesNotMatch(html, /class="type-dot/)
      assert.match(html, new RegExp(`Sample.*</h2>.*class="card-meta"><span class="type-chip type-${type}">.*${label}.*2 puffs`))
    }
  }
})

test('a match in hidden session details is shown and puff searches mark the numbered button', () => {
  const html = history([session], null, 'hybrid 2026-12-07 4 notes puff 2')
  assert.equal(html.match(/<mark>Hybrid<\/mark>/g)?.length, 1)
  assert.match(html, /<mark>2026-12-07<\/mark>/)
  assert.match(html, /<mark>4 notes<\/mark>/)
  assert.match(html, /aria-label="Puff 2 · [^>]+><mark>2<\/mark><\/button>/)
  assert.doesNotMatch(history(), />4 notes</)
})
