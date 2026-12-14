declare const __APP_VERSION__: string
declare const __BUILD_TIME__: string
declare const __FIREBASE_CONFIG__: typeof import('./cloud/project').projectConfig

/** Build-time variables the app reads through import.meta.env. See .env.example. */
interface ImportMetaEnv {
  readonly VITE_AGGREGATE_COUNTS_URL?: string
  readonly VITE_FIREBASE_APPCHECK_SITE_KEY?: string
  readonly VITE_FIREBASE_MEASUREMENT_ID?: string
  /** Legacy switch. Environments that still set it to "true" keep usage reporting off. */
  readonly VITE_FIREBASE_DISABLED?: string
}
