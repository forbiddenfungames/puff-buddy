import { TYPE_LABEL, type SessionStrain } from './types'

export interface SetupDraft {
  grams: string
  strain: SessionStrain | null
  /** Null shows the selected strain. A string means the user is searching for a replacement. */
  query: string | null
}

function draftKey(userId?: string) {
  return 'puff-tracker.setup.v1.' + (userId ? 'account.' + userId : 'device')
}

export function loadSetupDraft(userId?: string): SetupDraft {
  const empty = { grams: '', strain: null, query: null }
  try {
    const raw = localStorage.getItem(draftKey(userId))
    if (!raw) return empty
    const { grams, strain, query } = JSON.parse(raw) as {
      grams?: unknown
      strain?: { name?: unknown; type?: unknown } | null
      query?: unknown
    }
    return {
      grams: typeof grams === 'string' ? grams : '',
      strain:
        typeof strain?.name === 'string' &&
        strain.name.trim() &&
        Object.prototype.hasOwnProperty.call(TYPE_LABEL, strain.type as PropertyKey)
          ? (strain as SessionStrain)
          : null,
      query: typeof query === 'string' ? query : null,
    }
  } catch {
    return empty
  }
}

export function saveSetupDraft(edits: Partial<SetupDraft>, userId?: string) {
  try {
    // Merge only the edited fields so another tab's more recent edits survive.
    localStorage.setItem(draftKey(userId), JSON.stringify({ ...loadSetupDraft(userId), ...edits }))
  } catch {
    // The form remains usable in memory when browser storage is unavailable.
  }
}

export function clearSetupDraft(userId?: string) {
  localStorage.removeItem(draftKey(userId))
}
