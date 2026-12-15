import type { NotePolicy } from './noteVault'

export type EncryptionWork = 'encrypt' | 'decrypt' | 'unlock' | 'lock'

/** The one thing an account shows at any moment. Only 'journal' reveals session data. */
export type EncryptionView =
  /** Notes are not encrypted, or this tab has the key. */
  | 'journal'
  /** A change is running and the tab must stay open. */
  | 'working'
  | 'policy-error'
  /** Decryption finished here, and the server's confirmation is on its way. */
  | 'finishing-decryption'
  /** Waiting for the encryption setting or this browser's trusted key. */
  | 'checking'
  | 'locked'
  /** An interrupted change that needs the user to continue it. */
  | 'resume-decryption'
  | 'resume-encryption'
  /** An interrupted encryption that continues by itself. */
  | 'encrypting'

export function encryptionView(state: {
  /** Undefined until it is known. Null when notes are not encrypted. */
  policy: Pick<NotePolicy, 'status'> | null | undefined
  policyFailed: boolean
  /** This tab holds a key, whether or not it fits the current policy. */
  hasKey: boolean
  /** The key fits the current policy. */
  unlocked: boolean
  trustChecked: boolean
  work: EncryptionWork | null
  decrypted: boolean
  failed: boolean
  online: boolean
}): EncryptionView {
  const { policy, unlocked, work } = state
  // Unlocking keeps its form on screen until the password is accepted.
  if (work && (work !== 'unlock' || unlocked)) return 'working'
  if (state.policyFailed) return 'policy-error'
  if (state.decrypted) return 'finishing-decryption'
  if (policy === undefined) return 'checking'
  // A leftover key means the setting is still changing. Never show plaintext meanwhile.
  if (policy === null) return state.hasKey || work ? 'checking' : 'journal'
  if (!unlocked) return state.trustChecked ? 'locked' : 'checking'
  if (policy.status === 'ready') return 'journal'
  if (policy.status === 'decrypting') return 'resume-decryption'
  return !state.failed && state.online ? 'encrypting' : 'resume-encryption'
}
