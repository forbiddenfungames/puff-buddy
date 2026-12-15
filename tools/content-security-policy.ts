import type { Plugin } from 'vite'

interface Services {
  /** Hosts Firebase's sign-in frame. */
  authDomain: string
  measurementId?: string
  countsUrl?: string
  appCheckKey?: string
}

/**
 * Lists what the journal page may load and contact, for the services this
 * build uses. Scripts are limited to paths, because these Google hosts also
 * serve code that has nothing to do with Puff Buddy.
 */
export function contentSecurityPolicy({ authDomain, measurementId, countsUrl, appCheckKey }: Services): string {
  const analytics = (...sources: string[]) => (measurementId ? sources : [])
  const appCheck = (...sources: string[]) => (appCheckKey ? sources : [])
  const directives: Record<string, string[]> = {
    'default-src': ["'none'"],
    'script-src': [
      "'self'",
      // Firebase opens its sign-in frame with Google's gapi library.
      'https://apis.google.com/js/',
      'https://apis.google.com/_/scs/',
      ...analytics('https://www.googletagmanager.com/gtag/'),
      ...appCheck('https://www.google.com/recaptcha/', 'https://www.gstatic.com/recaptcha/'),
    ],
    'style-src': ["'self'"],
    'font-src': ["'self'"],
    'img-src': [
      "'self'",
      // The preview of a shared session.
      'blob:',
      // The picture of the signed-in Google account.
      'https://*.googleusercontent.com',
      // Firestore loads this to tell a lost connection from a failing server.
      'https://www.google.com/images/cleardot.gif',
      ...analytics('https://*.google-analytics.com', 'https://www.googletagmanager.com'),
    ],
    'connect-src': [
      "'self'",
      'https://identitytoolkit.googleapis.com',
      'https://securetoken.googleapis.com',
      'https://firestore.googleapis.com',
      ...(countsUrl ? [new URL(countsUrl).origin] : []),
      ...analytics(
        'https://*.google-analytics.com',
        'https://*.analytics.google.com',
        'https://www.googletagmanager.com',
      ),
      ...appCheck('https://content-firebaseappcheck.googleapis.com', 'https://www.google.com/recaptcha/'),
    ],
    'frame-src': [`https://${authDomain}`, ...appCheck('https://www.google.com/recaptcha/')],
    'worker-src': ["'self'"],
    'base-uri': ["'none'"],
    // Every form is handled in the page, so none may send its fields anywhere.
    'form-action': ["'none'"],
  }
  return Object.entries(directives)
    .map(([name, sources]) => `${name} ${sources.join(' ')}`)
    .join('; ')
}

/** GitHub Pages cannot send headers, so the policy travels in the page. Vite's dev server needs inline code. */
export function securityPolicy(services: Services): Plugin {
  return {
    name: 'puff-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      // The encoding must be declared in the first 1024 bytes, and the policy
      // only covers what comes after it.
      const encoding = /<meta charset="[^"]+" \/>\n/i
      if (!encoding.test(html)) throw new Error('index.html must start by declaring its encoding.')
      const policy = contentSecurityPolicy(services)
      return html.replace(
        encoding,
        tag => `${tag}    <meta http-equiv="Content-Security-Policy" content="${policy}" />\n`,
      )
    },
  }
}
