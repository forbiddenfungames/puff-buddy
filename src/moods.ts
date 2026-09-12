export interface Mood {
  emoji: string
  label: string
  tone: 'positive' | 'negative'
}

/** Leafly's effect labels, plus custom feelings. Keep existing emojis stable for saved counts. */
export const MOODS: Mood[] = [
  // Each row keeps related feelings together in the four-column picker.
  { emoji: '😄', label: 'Happy', tone: 'positive' },
  { emoji: '😂', label: 'Funny', tone: 'positive' },
  { emoji: '🤩', label: 'Euphoric', tone: 'positive' },
  { emoji: '🎈', label: 'Uplifted', tone: 'positive' },

  { emoji: '🗣️', label: 'Talkative', tone: 'positive' },
  { emoji: '🫶', label: 'Empathic', tone: 'positive' },
  { emoji: '💋', label: 'Aroused', tone: 'positive' },
  { emoji: '✨', label: 'Tingly', tone: 'positive' },

  { emoji: '⚡', label: 'Energetic', tone: 'positive' },
  { emoji: '🎯', label: 'Focused', tone: 'positive' },
  { emoji: '🧠', label: 'Smart', tone: 'positive' },
  { emoji: '🎨', label: 'Creative', tone: 'positive' },

  { emoji: '🍕', label: 'Hungry', tone: 'positive' },
  { emoji: '😴', label: 'Sleepy', tone: 'positive' },
  { emoji: '😌', label: 'Relaxed', tone: 'positive' },
  { emoji: '🌙', label: 'Dreamy', tone: 'positive' },

  { emoji: '😰', label: 'Anxious', tone: 'negative' },
  { emoji: '👀', label: 'Paranoid', tone: 'negative' },
  { emoji: '😶', label: 'Silent', tone: 'negative' },
  { emoji: '🛋️', label: 'Couch-locked', tone: 'negative' },

  { emoji: '😵‍💫', label: 'Dizzy', tone: 'negative' },
  { emoji: '🤕', label: 'Headache', tone: 'negative' },
  { emoji: '👁️', label: 'Dry eyes', tone: 'negative' },
  { emoji: '🏜️', label: 'Dry mouth', tone: 'negative' },
]

/** Derive display colors without changing saved events; unknown imported labels stay neutral. */
export function moodToneClass(label: string): string {
  const currentLabel = label === 'Withdrawn' ? 'Silent' : label === 'Giggly' ? 'Funny' : label
  const mood = MOODS.find(m => m.label === currentLabel)
  return `effect-${mood?.tone ?? 'neutral'}`
}
