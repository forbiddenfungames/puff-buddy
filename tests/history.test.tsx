import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { HistoryEmotion } from '../src/historySearch'
import { HistoryScreen } from '../src/screens/HistoryScreen'
import { SessionDetail } from '../src/screens/SessionDetail'
import type { Session } from '../src/types'

const session: Session = {
  id: 'saved',
  date: '2026-12-07',
  strain: { name: 'Blue Dream', type: 'hybrid' },
  grams: 1,
  startedAt: 1000,
  endedAt: 600000,
  puffs: [
    {
      n: 1,
      startedAt: 1000,
      endedAt: 180000,
      events: [
        { id: 'a', kind: 'note', at: 2000, text: 'First note\nsecond line' },
        { id: 'b', kind: 'mood', at: 3000, emoji: '😄', label: 'Happy' },
        { id: 'c', kind: 'note', at: 90000, text: 'Second note' },
        { id: 'd', kind: 'mood', at: 92000, emoji: '😌', label: 'Relaxed' },
      ],
    },
    {
      n: 4,
      startedAt: 180000,
      endedAt: 600000,
      events: [
        { id: 'e', kind: 'mood', at: 181000, emoji: '😄', label: 'Happy' },
        { id: 'f', kind: 'mood', at: 182000, emoji: '🎯', label: 'Focused' },
        { id: 'g', kind: 'mood', at: 183000, emoji: '🎨', label: 'Creative' },
        { id: 'h', kind: 'mood', at: 184000, emoji: '😴', label: 'Sleepy', groupId: 'popup' },
        { id: 'i', kind: 'note', at: 184000, text: 'Popup note', groupId: 'popup' },
        { id: 'j', kind: 'note', at: 184000, text: 'Last note' },
      ],
    },
  ],
}

function history(
  sessions = [session],
  active: Session | null = null,
  query = '',
  tab: 'sessions' | 'statistics' = 'sessions',
  strain?: string,
  filters: string[] = [],
  emotions: HistoryEmotion[] = [],
) {
  return renderToStaticMarkup(
    <HistoryScreen
      store={{ version: 1, sessions, active }}
      tab={tab}
      onTabChange={() => {}}
      search={{ query, filters, emotions }}
      onSearchChange={() => {}}
      strain={strain}
      onStrainChange={() => {}}
      onOpenActive={() => {}}
      onEdit={() => {}}
    />,
  )
}

test('History renders twenty finished cards at a time and searches beyond the first page', () => {
  const sessions = Array.from({ length: 25 }, (_, i) => ({
    ...session,
    id: String(i),
    strain: { ...session.strain, name: i === 24 ? 'Oldest match' : 'Blue Dream' },
  }))
  const first = history(sessions)
  assert.equal(first.match(/<article\b/g)?.length, 20)
  assert.match(first, /Show more sessions/)
  assert.doesNotMatch(first, /Oldest match/)
  assert.match(history(sessions, null, 'Oldest'), /<mark>Oldest<\/mark> match/)
})

test('offline Statistics shows available records and identifies the scope of its totals', () => {
  const html = renderToStaticMarkup(
    <HistoryScreen
      store={{ version: 1, sessions: [session], active: null }}
      cached
      journalLoaded
      tab="statistics"
      onTabChange={() => {}}
      onStrainChange={() => {}}
      search={{ query: '', filters: [], emotions: [] }}
      onSearchChange={() => {}}
      onOpenActive={() => {}}
      onEdit={() => {}}
    />,
  )
  assert.match(html, /Cached totals/)
  assert.match(html, /Blue Dream/)
  assert.doesNotMatch(html, /All-time totals/)
})

test('History opens on Sessions and offers a separate Statistics tab', () => {
  const html = history()
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>(?:(?!<\/button>).)*Sessions<\/button>/)
  assert.match(html, /role="tab"[^>]*aria-selected="false"[^>]*>(?:(?!<\/button>).)*Statistics<\/button>/)
  assert.match(html, /Search history/)
  assert.doesNotMatch(html, /All-time totals|1 session · 2 puffs · 1 g/)
})

test('Statistics shows all saved sessions and per-strain values independent of search and the active session', () => {
  const other: Session = {
    ...session,
    id: 'other',
    strain: { name: 'Sunrise', type: 'sativa' },
    grams: 0.125,
    startedAt: 0,
    endedAt: 61 * 60_000,
    puffs: [{ n: 1, startedAt: 0, events: [{ kind: 'mood', id: 'k', at: 1, label: 'Anxious', emoji: '😰' }] }],
  }
  const active = { ...session, id: 'active', endedAt: undefined, strain: { ...other.strain, name: 'Live strain' } }
  const html = history([other, session], active, 'sunrise', 'statistics')
  assert.match(html, /role="tab"[^>]*aria-selected="true"[^>]*>(?:(?!<\/button>).)*Statistics<\/button>/)
  assert.doesNotMatch(html, /Live strain|Search history|First note|Edit session|Session timeline/)
  const text = (markup: string) =>
    markup
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const summary = html.match(/<dl\b[^>]*>(.*?)<\/dl>/)?.[1] ?? ''
  assert.equal(
    text(summary),
    'Sessions 2 Puffs 3 Grams 1.125 Total time 1h 10m Positive moods 6 Negative moods 1 Notes 4',
  )
  const rows = [...html.matchAll(/<tr\b[^>]*>(.*?)<\/tr>/g)].map(row => text(row[1]))
  assert.equal(rows[0], 'Strain Sessions Puffs Grams Total time Positive moods Negative moods Notes')
  assert.deepEqual(rows.slice(1), ['Blue Dream 1 2 1 9m 6 0 4', 'Sunrise 1 1 0.125 1h 01m 0 1 0'])
})

test('Statistics keeps small gram amounts without floating point artifacts', () => {
  const saved = [0.1, 0.2, 0.001].map((grams, index) => ({ ...session, grams, id: String(index) }))
  const stats = history(saved, null, '', 'statistics')
  assert.match(stats, /<dd>0\.301<\/dd>/)
  assert.match(stats, />0\.301<\/td>/)
})

test('every strain heading is a sort button, with Sessions descending on first render', () => {
  const other: Session = { ...session, id: 'other', strain: { name: 'Amber', type: 'indica' } }
  const html = history([other, session, { ...session, id: 'repeat' }], null, '', 'statistics')
  const head = html.match(/<thead>(.*?)<\/thead>/)?.[1] ?? ''
  const labels = [...head.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)].map(m => m[1].replace(/<[^>]+>/g, '').trim())
  assert.deepEqual(labels, [
    'Strain',
    'Sessions',
    'Puffs',
    'Grams',
    'Total time',
    'Positive moods',
    'Negative moods',
    'Notes',
  ])
  assert.equal(head.match(/aria-sort=/g)?.length, 1)
  assert.match(head, /<th\b[^>]*aria-sort="descending"[^>]*>.*?Sessions.*?<svg aria-hidden="true"/)
  assert.equal(head.match(/<svg\b/g)?.length, 1)
  assert.match(html, /<tbody>.*Blue Dream.*Amber/)
})

test('Statistics explains when totals will appear if the only session is still active', () => {
  const html = history([], { ...session, endedAt: undefined }, '', 'statistics')
  assert.match(html, /[Ff]inish.*session/)
  assert.doesNotMatch(html, /Blue Dream|<table|Search history/)
})

test('each Statistics strain name opens the saved sessions in that group', () => {
  const second = { ...session, id: 'later', strain: { ...session.strain, name: 'BLUE-DREAM' }, puffs: [] }
  const similar = { ...session, id: 'similar', strain: { ...session.strain, name: 'Blue Dream #2' } }
  const mention = {
    ...session,
    id: 'mention',
    strain: { ...session.strain, name: 'Sunrise' },
    puffs: [{ n: 1, startedAt: 0, events: [{ kind: 'note' as const, id: 'a', at: 1, text: 'Like Blue Dream' }] }],
  }
  const saved = [session, second, similar, mention]
  const active = { ...session, id: 'active', endedAt: undefined }
  const stats = history(saved, active, '', 'statistics')
  assert.doesNotMatch(stats, /Open in Leafly/)
  const names = [...stats.matchAll(/<button[^>]*aria-label="Show sessions for [^"]+"[^>]*>(.*?)<\/button>/g)].map(
    m => m[1],
  )
  assert.deepEqual(names, ['Blue Dream', 'Blue Dream #2', 'Sunrise'])

  const html = history(saved, active, '', 'sessions', 'Blue Dream')
  assert.match(html, /Clear strain filter/)
  assert.doesNotMatch(html, /2 sessions · 2 puffs · 2 g/)
  assert.match(html, /<h2 class="card-strain">Blue Dream<\/h2>/)
  assert.match(html, /<h2 class="card-strain">BLUE-DREAM<\/h2>/)
  assert.doesNotMatch(html, /Blue Dream #2|Sunrise|Like Blue Dream|Active session/)

  const narrowed = history(saved, active, 'happy', 'sessions', 'Blue Dream')
  assert.doesNotMatch(narrowed, /1 session · 2 puffs · 1 g/)
  assert.match(narrowed, /<mark>Happy<\/mark>/)
  assert.doesNotMatch(narrowed, /Blue Dream #2|Sunrise|BLUE-DREAM|Active session/)
})

test('only the selected strain filter has a leaf before its name', () => {
  const html = history([session], null, '', 'sessions', 'Blue Dream', ['first'], [{ emoji: '😄', label: 'Happy' }])
  const filters = html.match(/<button[^>]*class="history-filter"[^>]*>.*?<\/button>/g) ?? []
  assert.equal(filters.length, 3)
  assert.match(
    filters[0],
    /Clear strain filter for Blue Dream".*<img[^>]*src="\.\/puff-buddy\.svg"[^>]*alt="".*Blue Dream/,
  )
  assert.doesNotMatch(filters.slice(1).join(''), /<img|<svg/)
})

test('the unnamed statistics group and filters with no remaining sessions are usable', () => {
  const unnamed = { ...session, strain: { ...session.strain, name: '   ' } }
  const html = history([unnamed], null, '', 'sessions', 'Unknown strain')
  assert.match(html, /Clear strain filter for Unknown strain/)
  assert.match(html, /First note/)
  const none = history([session], null, '', 'sessions', 'Missing strain')
  assert.match(none, /No matching sessions.*Show all sessions/)
  assert.doesNotMatch(none, /No finished sessions yet|First note/)
})

function detail(editing: boolean, canResume = true, justFinished = false, input = session) {
  return renderToStaticMarkup(
    <SessionDetail
      session={input}
      editing={editing}
      canResume={canResume}
      justFinished={justFinished}
      onBack={() => {}}
      onNew={() => {}}
      onEdit={() => {}}
      onCloseEdit={() => {}}
      onSave={() => true}
      onDelete={() => {}}
      onResume={() => true}
    />,
  )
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
  assert.match(html, /😄[^😌]*Happy[^😌]*×2/u)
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
  assert.match(html, /No finished sessions yet\.<\/p><p>This one’s still in progress\.<\/p>/)
  assert.doesNotMatch(html, /class="tally"|Edit session|Share session/)
  const empty = history([{ ...session, puffs: [] }])
  assert.match(empty, /0 puffs/)
  assert.doesNotMatch(empty, /<ol|effect-tag/)
  assert.doesNotMatch(empty, /No finished sessions yet/)
  assert.match(history([]), /No finished sessions yet\.<\/p><p>Start your first one in New session\.<\/p>/)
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

test('edit and completed sessions show empty puff timing without a log placeholder', () => {
  const input = structuredClone(session)
  input.puffs[1].events = []
  for (const html of [detail(true, true, false, input), detail(false, true, true, input)]) {
    const text = html.replace(/<[^>]+>/g, ' ')
    assert.match(text, /Puff 1[\s\S]*First note[\s\S]*Puff 2\s+\d{2}:\d{2} · 7m/)
    assert.ok(!html.includes('Nothing logged for this puff.'))
    assert.doesNotMatch(html, /class="feed-empty"/)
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

test('History searches across fields and filters the active card without showing aggregate counts', () => {
  const other: Session = { ...session, id: 'other', strain: { name: 'Other strain', type: 'indica' }, puffs: [] }
  const active = { ...other, id: 'active', endedAt: undefined, strain: { ...other.strain, name: 'My live strain' } }
  const html = history([other, session], active, 'blue SLEEPY popup')
  assert.match(html, /type="search"/)
  assert.match(html, /Clear search/)
  assert.match(html, /<mark>Blue<\/mark> Dream/)
  assert.match(html, /<mark>Sleepy<\/mark>/)
  assert.match(html, /<mark>Popup<\/mark> note/)
  assert.doesNotMatch(html, /1 session · 2 puffs · 1 g/)
  assert.doesNotMatch(html, /Other strain|My live strain/)
  const liveOnly = history([other, session], active, 'my live')
  assert.match(liveOnly.replaceAll(/<\/?mark>/g, ''), /My live strain/)
  assert.doesNotMatch(liveOnly, /Blue Dream|Other strain|No finished sessions yet|No matching sessions/)
  const none = history([session], active, 'unrelated')
  assert.match(none, /No matching sessions/)
  assert.doesNotMatch(none, /Blue Dream|My live strain|No finished sessions yet/)
  assert.match(history([other, session], active, '   '), /My live strain.*Other strain.*Blue Dream/)
})

test('History suggests each matching saved strain once, with exact names first', () => {
  const saved = ['Super Amnesia', 'Amnesia Haze', 'Amnesia', 'AMNESIA', 'Amnesia-Haze', 'Mango'].map((name, i) => ({
    ...session,
    id: String(i),
    strain: { ...session.strain, name },
  }))
  saved[5].puffs = [{ n: 1, startedAt: 0, events: [{ kind: 'note', id: 'm', at: 1, text: 'Amnesia' }] }]
  const active = { ...session, endedAt: undefined, strain: { ...session.strain, name: 'Amnesia Live' } }
  const suggestions = (html: string) => [...html.matchAll(/aria-label="Filter by strain ([^"]+)"/g)].map(m => m[1])
  const html = history(saved, active, '  AMNESIA  ')
  assert.deepEqual(suggestions(html), ['Amnesia', 'Amnesia Haze', 'Super Amnesia'])
  assert.equal(html.match(/<article/g)?.length, 7)
  assert.deepEqual(suggestions(history(saved, active, 'amne')), suggestions(html))
  assert.deepEqual(suggestions(history(saved, active, '   ')), [])
  assert.deepEqual(suggestions(history(saved, active, 'happy')), [])
  assert.deepEqual(suggestions(history(saved, active, 'amne', 'sessions', 'Amnesia')), [])

  const exact = history(saved, active, '', 'sessions', 'Amnesia')
  assert.equal(exact.match(/<article/g)?.length, 2)
  assert.match(exact, /Clear strain filter for Amnesia/)
  assert.doesNotMatch(exact, /Amnesia Haze|Super Amnesia|Amnesia Live|Mango|<mark>/)
})

test('strain suggestions respect keyword filters and match custom names without accents', () => {
  const custom = { ...session, strain: { ...session.strain, custom: true, name: 'Crème Brûlée' } }
  const other = { ...session, id: 'second', strain: { ...session.strain, name: 'Creme Pie' }, puffs: [] }
  const html = history([custom, other], null, 'creme', 'sessions', undefined, ['happy'])
  assert.match(html, /Filter by strain Crème Brûlée/)
  assert.doesNotMatch(html, /Creme Pie/)
})

test('Happy filters on recorded emotions, excluding notes, strain names and longer labels', () => {
  const happy = { emoji: '😄', label: 'Happy' }
  const note: Session = {
    ...session,
    id: 'note',
    strain: { name: 'Mango', type: 'hybrid' },
    puffs: [{ n: 1, startedAt: 0, events: [{ kind: 'note', id: 'n', at: 1, text: 'happy 😄' }] }],
  }
  const name = { ...session, id: 'name', strain: { ...session.strain, name: 'Happy Haze' }, puffs: [] }
  const longer: Session = {
    ...session,
    id: 'longer',
    strain: { name: 'Mint', type: 'hybrid' },
    puffs: [{ n: 1, startedAt: 0, events: [{ kind: 'mood', id: 'm', at: 1, label: 'Unhappy', emoji: '🙁' }] }],
  }
  const saved = [note, name, longer, session]
  const broad = history(saved, null, 'HApp')
  assert.equal(broad.match(/<article/g)?.length, 4)
  assert.equal(broad.match(/aria-label="Filter by emotion Happy"/g)?.length, 1)
  assert.match(broad, /Filter by strain Happy Haze/)
  assert.doesNotMatch(history([note, name], null, 'happy'), /Filter by emotion/)
  assert.match(history([session], null, '😄'), /Filter by emotion Happy/)
  const exact = history(saved, null, '', 'sessions', undefined, [], [happy])
  assert.match(exact, /Clear emotion filter for Happy/)
  assert.equal(exact.match(/<article/g)?.length, 1)
  assert.match(exact, /Blue Dream/)
  assert.doesNotMatch(exact, /Happy Haze|Mango|Mint|<mark>/)
})

test('emotions combine with other emotions, exact strains and keywords in one session', () => {
  const happy = { emoji: '😄', label: 'Happy' }
  const focused = { emoji: '🎯', label: 'Focused' }
  const missing = { ...session, id: 'missing', puffs: session.puffs.slice(0, 1) }
  const other = { ...session, id: 'other', strain: { ...session.strain, name: 'Blue Dream Haze' } }
  const saved = [session, missing, other]
  const html = history(saved, null, 'foc', 'sessions', 'Blue Dream', ['first'], [happy])
  assert.match(html, /Filter by emotion Focused/)
  assert.match(html, /<mark>Foc<\/mark>used/)
  assert.doesNotMatch(html, /<mark>Happy|Filter by emotion Happy/)
  const exact = history(saved, null, '', 'sessions', 'Blue Dream', ['first'], [happy, focused])
  assert.equal(exact.match(/<article/g)?.length, 1)
  assert.match(exact, /Clear emotion filter for Focused/)
  assert.doesNotMatch(exact, /Blue Dream Haze|<mark>/)
  assert.match(
    history(saved, null, '', 'sessions', undefined, ['unrelated'], [happy]),
    /No matching sessions.*Show all sessions/,
  )
  const active = { ...session, id: 'active', endedAt: undefined }
  assert.match(history([], active, 'happy'), /Filter by emotion Happy/)
  assert.match(history([missing], active, '', 'sessions', undefined, [], [focused]), /Active session/)
})

test('keyword chips below search narrow strain results alongside any live text', () => {
  const other = { ...session, id: 'other', strain: { ...session.strain, name: 'Sunrise' } }
  const noNotes = { ...session, id: 'blank', puffs: [] }
  const html = history([other, session, noNotes], null, 'happy', 'sessions', 'Blue Dream', ['Popup note', '2 puffs'])
  assert.match(
    html,
    /type="search".*Clear strain filter for Blue Dream.*Clear keyword filter for Popup note.*Clear keyword filter for 2 puffs/,
  )
  assert.equal(html.match(/<article/g)?.length, 1)
  assert.match(html, /Popup note<\/span>/)
  assert.match(html, /<mark>Happy<\/mark>/)
  assert.doesNotMatch(html, /<mark>(?!Happy<\/mark>)/)
  assert.doesNotMatch(html, /Sunrise|1 session ·/)
  const none = history([session], null, '', 'sessions', undefined, ['unrelated'])
  assert.match(none, /Clear keyword filter for unrelated.*No matching sessions.*Show all sessions/)
  assert.doesNotMatch(none, /Clear search|Blue Dream/)
})

test('green filters keep matching saved and active sessions without yellow highlights', () => {
  const active = { ...session, id: 'active', endedAt: undefined }
  const other = { ...session, id: 'other', puffs: [] }
  const html = history([other, session], active, '', 'sessions', undefined, ['Blue', 'happy', 'Popup note', 'puff 2'])
  assert.equal(html.match(/<article/g)?.length, 2)
  assert.match(html, /Active session/)
  assert.match(html, /Edit session/)
  assert.doesNotMatch(html, /<mark>|0 puffs/)
})

test('each keyword filter is parsed independently of the next search', () => {
  const html = history([session], null, 'notes', 'sessions', undefined, ['2'])
  assert.match(html, />2 puffs<\/span>/)
  assert.match(html, /4 <mark>notes<\/mark>/)
  assert.doesNotMatch(html, /No matching sessions/)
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
  for (const [type, label] of [
    ['indica', 'Indica'],
    ['sativa', 'Sativa'],
    ['hybrid', 'Hybrid'],
    ['unknown', 'Custom'],
  ] as const) {
    const input = { ...session, strain: { name: 'Sample', type } }
    for (const html of [history([input]), history([], { ...input, endedAt: undefined })]) {
      assert.doesNotMatch(html, /class="type-dot/)
      assert.match(
        html,
        new RegExp(`Sample.*</h2>.*class="card-meta"><span class="type-chip type-${type}">.*${label}.*2 puffs`),
      )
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
