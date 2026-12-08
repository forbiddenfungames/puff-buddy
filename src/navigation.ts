export type LiveDialog = { name: 'finish'; id: string } | { name: 'discard'; id: string; puff: number }
export type HistoryTab = 'sessions' | 'statistics'
export type View =
  | { name: 'session'; dialog?: LiveDialog }
  | { name: 'history'; tab?: HistoryTab; strain?: string }
  | { name: 'settings' }
  | { name: 'detail'; id: string; justFinished?: boolean; editing?: boolean }

type Browser = Pick<Window, 'location' | 'history'>
type Entry = { path: string; parents: string[]; justFinished?: boolean }

const strainPrefix = '#/history?strain='

// Hash routes also work on static hosts such as GitHub Pages, including reloads.
export function viewPath(view: View): string {
  if (view.name === 'settings') return '#/settings'
  if (view.name === 'history') {
    if (view.tab === 'statistics') return '#/history?tab=statistics'
    const strain = view.strain?.trim()
    return strain ? strainPrefix + encodeURIComponent(strain) : '#/history'
  }
  if (view.name === 'detail') return `#/history/${encodeURIComponent(view.id)}${view.editing ? '/edit' : ''}`
  const dialog = view.dialog
  return dialog
    ? `#/session/${encodeURIComponent(dialog.id)}/${dialog.name}${dialog.name === 'discard' ? `/${dialog.puff}` : ''}`
    : '#/session'
}

export function parseView(hash: string): View {
  try {
    // Keep every #/history/<id> available for imported sessions.
    if (hash === '#/history?tab=statistics') return { name: 'history', tab: 'statistics' }
    if (hash.startsWith(strainPrefix)) {
      const strain = decodeURIComponent(hash.slice(strainPrefix.length)).trim()
      return strain ? { name: 'history', strain } : { name: 'history' }
    }
    const parts = hash.replace(/^#\//, '').split('/').map(decodeURIComponent)
    if (parts[0] === 'settings' && parts.length === 1) return { name: 'settings' }
    if (parts[0] === 'history') {
      if (parts.length === 1) return { name: 'history' }
      if (parts[1] && (parts.length === 2 || (parts.length === 3 && parts[2] === 'edit'))) {
        return { name: 'detail', id: parts[1], ...(parts[2] === 'edit' ? { editing: true } : {}) }
      }
    }
    if (parts[0] === 'session' && parts[1]) {
      if (parts.length === 3 && parts[2] === 'finish') return { name: 'session', dialog: { name: 'finish', id: parts[1] } }
      const puff = Number(parts[3])
      if (parts.length === 4 && parts[2] === 'discard' && Number.isSafeInteger(puff) && puff > 0) {
        return { name: 'session', dialog: { name: 'discard', id: parts[1], puff } }
      }
    }
  } catch {
    // A malformed or outdated link should still open a usable screen.
  }
  return { name: 'session' }
}

function currentEntry(browser: Browser): Entry | undefined {
  const entry = browser.history.state?.puffTracker as Entry | undefined
  return entry?.path === browser.location.hash && Array.isArray(entry.parents) && entry.parents.every(path => typeof path === 'string') ? entry : undefined
}

export function readView(browser: Browser): View {
  const view = parseView(browser.location.hash)
  return view.name === 'detail' && currentEntry(browser)?.justFinished
    ? { ...view, justFinished: true }
    : view
}

export function navigate(browser: Browser, view: View, replace = false): View {
  const path = viewPath(view)
  // Repeated taps on the current tab must not add extra Back steps.
  const replacing = replace || path === browser.location.hash
  const parents = currentEntry(browser)?.parents ?? []
  const entry: Entry = {
    path,
    parents: replacing ? parents : [...parents, browser.location.hash],
    justFinished: view.name === 'detail' && view.justFinished === true,
  }
  browser.history[replacing ? 'replaceState' : 'pushState']({ ...browser.history.state, puffTracker: entry }, '', path)
  return view
}

export function backTo(browser: Browser, fallback: View): View | undefined {
  // App Back/Cancel buttons consume the matching entry instead of creating a loop.
  const parents = currentEntry(browser)?.parents ?? []
  const target = viewPath(fallback)
  for (let i = parents.length - 1; i >= 0; i--) {
    if (parents[i] === target || (target === '#/history' && parents[i].startsWith(strainPrefix))) {
      browser.history.go(i - parents.length)
      return undefined
    }
  }
  // Direct links have no known in-app parent; never send them to another website.
  return navigate(browser, fallback, true)
}
