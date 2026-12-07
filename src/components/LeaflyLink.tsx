import type { SessionStrain } from '../types'

const LEAFLY = 'https://www.leafly.com'

function leaflyHref(strain: SessionStrain): string {
  const name = strain.name.trim()
  if (!name) return `${LEAFLY}/strains`

  if (!strain.custom && strain.type !== 'unknown' && /^[a-z0-9]+(?:[ -]+(?:#\d+|×|[a-z0-9]+))*$/i.test(name)) {
    // Reverse the catalog's display formatting, including the double hyphen in numbered variants.
    const slug = name.toLowerCase().replace(/ +/g, '-').replace(/#/g, '-').replace(/×/g, 'x')
    return `${LEAFLY}/strains/${slug}`
  }

  return `${LEAFLY}/search?${new URLSearchParams({ q: name })}`
}

export function LeaflyLink({ strain }: { strain: SessionStrain }) {
  return (
    <a
      className="leafly-link"
      href={leaflyHref(strain)}
      aria-label="Open in Leafly"
      title="Open in Leafly"
      target="_blank"
      rel="noopener noreferrer"
      referrerPolicy="no-referrer"
    >
      <svg
        aria-hidden="true"
        width="16"
        height="16"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M9 3h4v4M13 3 7 9M6 4H4a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-2" />
      </svg>
    </a>
  )
}
