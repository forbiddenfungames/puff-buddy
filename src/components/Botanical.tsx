const LEAF_PATH = 'M50 78 C40 87 25 87 16 83 L22 78 14 76 21 72 10 68 17 65 3 51 23 54 20 47 31 53 28 44 39 57 29 36 24 37 24 28 18 19 29 23 33 21 35 31 40 30 45 49 42 29 46 30 44 21 48 22 50 3 55 22 58 21 56 31 60 30 55 49 65 30 69 31 71 21 76 23 86 19 80 29 80 37 74 36 62 57 74 44 71 53 82 47 79 54 99 51 85 65 92 68 80 72 88 76 80 78 86 83 C73 88 60 87 50 78Z'

/** Shared, scalable cannabis mark for the app's botanical identity. */
export function LeafMark({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 102 100" fill="none" aria-hidden="true" focusable="false">
      <path d={LEAF_PATH} fill="currentColor" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M50 72v23" stroke="currentColor" strokeWidth="5" strokeLinecap="round" />
    </svg>
  )
}

export function BudMascot({ className = '' }: { className?: string }) {
  return (
    <svg className={'bud-mascot ' + className} viewBox="0 0 360 310" fill="none" aria-hidden="true" focusable="false">
      <circle cx="180" cy="151" r="125" fill="var(--lilac)" stroke="var(--ink)" strokeWidth="2" />
      <circle cx="180" cy="151" r="109" stroke="var(--ink)" strokeOpacity=".2" strokeDasharray="3 7" />
      <ellipse cx="182" cy="267" rx="62" ry="9" fill="var(--ink)" opacity=".1" />
      <g className="bud-leaf" transform="translate(64 21) scale(2.3)">
        <path d="M50 74v23" stroke="var(--ink)" strokeWidth="5" strokeLinecap="round" />
        <path d={LEAF_PATH} fill="var(--leaf)" stroke="var(--ink)" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M50 18v34M27 30l16 25M76 30 60 55M15 57l24 9M86 57 62 66" stroke="var(--ink)" strokeWidth="1" strokeLinecap="round" opacity=".35" />
        <ellipse cx="43" cy="63" rx="2.7" ry="5" fill="var(--ink)" />
        <ellipse cx="58" cy="63" rx="2.7" ry="5" fill="var(--ink)" />
        <path d="M44 73q7 7 13-1" stroke="var(--ink)" strokeWidth="2" strokeLinecap="round" />
        <ellipse cx="36" cy="71" rx="4" ry="2" fill="var(--lime)" />
        <ellipse cx="65" cy="71" rx="4" ry="2" fill="var(--lime)" />
      </g>
      <g stroke="var(--ink)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="m43 74 3-12 4 12 12 4-12 4-4 12-3-12-12-4Z" fill="var(--sunflower)" />
        <path d="m308 178 3-10 3 10 10 3-10 3-3 10-3-10-10-3Z" fill="var(--sunflower)" />
        <path d="m287 43 5-7m6 20 9-1M37 213l-8 5m16 2-1 9" />
      </g>
      <circle cx="312" cy="109" r="5" fill="var(--leaf)" />
      <circle cx="63" cy="247" r="4" fill="var(--lilac)" stroke="var(--ink)" strokeWidth="2" />
    </svg>
  )
}
