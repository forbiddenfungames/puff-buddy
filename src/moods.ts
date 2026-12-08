export interface Mood {
  emoji: string
  label: string
  tone: 'positive' | 'negative'
}

/** Leafly's effect labels, plus custom feelings. Keep existing emojis stable for saved counts. */
export const MOODS: Mood[] = [
  // Related feelings stay adjacent within each tone in the emoji picker.
  { emoji: '😄', label: 'Happy', tone: 'positive' },
  { emoji: '😂', label: 'Funny', tone: 'positive' },
  { emoji: '🤭', label: 'Giggly', tone: 'positive' },
  { emoji: '🤩', label: 'Euphoric', tone: 'positive' },
  { emoji: '🎈', label: 'Uplifted', tone: 'positive' },

  { emoji: '🗣️', label: 'Talkative', tone: 'positive' },
  { emoji: '🤝', label: 'Social', tone: 'positive' },
  { emoji: '🫶', label: 'Empathic', tone: 'positive' },
  { emoji: '💋', label: 'Aroused', tone: 'positive' },
  { emoji: '✨', label: 'Tingly', tone: 'positive' },

  { emoji: '⚡', label: 'Energetic', tone: 'positive' },
  { emoji: '🎯', label: 'Focused', tone: 'positive' },
  { emoji: '🧠', label: 'Smart', tone: 'positive' },
  { emoji: '🎨', label: 'Creative', tone: 'positive' },

  { emoji: '😌', label: 'Relaxed', tone: 'positive' },
  { emoji: '😴', label: 'Sleepy', tone: 'positive' },
  { emoji: '🌙', label: 'Dreamy', tone: 'positive' },
  { emoji: '🕊️', label: 'Flying', tone: 'positive' },
  { emoji: '🍕', label: 'Hungry', tone: 'positive' },

  { emoji: '😰', label: 'Anxious', tone: 'negative' },
  { emoji: '👀', label: 'Paranoid', tone: 'negative' },
  { emoji: '🫣', label: 'Shy', tone: 'negative' },
  { emoji: '😶', label: 'Silent', tone: 'negative' },

  { emoji: '🦋', label: 'Distracted', tone: 'negative' },
  { emoji: '💭', label: 'Forgetful', tone: 'negative' },
  { emoji: '🫠', label: 'Hallucination', tone: 'negative' },
  { emoji: '😵‍💫', label: 'Dizzy', tone: 'negative' },
  { emoji: '🤕', label: 'Headache', tone: 'negative' },

  { emoji: '🥱', label: 'Tired', tone: 'negative' },
  { emoji: '🛋️', label: 'Couch-locked', tone: 'negative' },
  { emoji: '🥀', label: 'Impotent', tone: 'negative' },

  { emoji: '👁️', label: 'Dry eyes', tone: 'negative' },
  { emoji: '👁️‍🗨️', label: 'Red eyes', tone: 'negative' },
  { emoji: '🏜️', label: 'Dry mouth', tone: 'negative' },

  { emoji: '🥶', label: 'Cold', tone: 'negative' },
  { emoji: '🥵', label: 'Hot', tone: 'negative' },
  { emoji: '💓', label: 'Palpitation', tone: 'negative' },
]

const tones = new Map(MOODS.map(m => [m.label, m.tone]))
const legacyLabels = new Map([
  ['Withdrawn', 'Silent'],
  ['Forgetfulness', 'Forgetful'],
  ['Forgetfull', 'Forgetful'],
  ['Impotence', 'Impotent'],
])

/** Resolve saved labels without rewriting history or guessing at unknown imports. */
export function moodTone(label: string): Mood['tone'] | undefined {
  return tones.get(legacyLabels.get(label) ?? label)
}

export function moodToneClass(label: string): string {
  return `effect-${moodTone(label) ?? 'neutral'}`
}

/** Shared display order: Good, then Bad, in the same order as the picker. */
export function compareMoods(a: { emoji?: string; label: string }, b: { emoji?: string; label: string }): number {
  const order = (value: { emoji?: string; label: string }) => {
    const index = MOODS.findIndex(m => m.emoji === value.emoji || m.label === value.label)
    return index < 0 ? MOODS.length : index
  }
  return order(a) - order(b)
}
