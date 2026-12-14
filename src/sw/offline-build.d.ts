/** Prepended to the worker by tools/offline-shell.ts at build time. */
declare const offlineBuild: {
  revision: string
  /** Precached on install. */
  shell: string[]
  /** Cached on first use. */
  optional: string[]
}
