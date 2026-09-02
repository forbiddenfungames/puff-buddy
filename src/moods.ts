export interface Mood {
  emoji: string
  label: string
}

/** Mood vocabulary, loosely following Leafly's effect names plus a few head-states. */
export const MOODS: Mood[] = [
  { emoji: '😌', label: 'Relaxed' },
  { emoji: '😄', label: 'Happy' },
  { emoji: '🤩', label: 'Euphoric' },
  { emoji: '🎈', label: 'Uplifted' },
  { emoji: '🎨', label: 'Creative' },
  { emoji: '⚡', label: 'Energetic' },
  { emoji: '🎯', label: 'Focused' },
  { emoji: '😂', label: 'Giggly' },
  { emoji: '🗣️', label: 'Talkative' },
  { emoji: '✨', label: 'Tingly' },
  { emoji: '😴', label: 'Sleepy' },
  { emoji: '🍕', label: 'Hungry' },
  { emoji: '😵‍💫', label: 'Dizzy' },
  { emoji: '😰', label: 'Anxious' },
  { emoji: '👀', label: 'Paranoid' },
  { emoji: '🛋️', label: 'Couch-locked' },
]
