// Public Firebase web configuration; access is protected by firestore.rules.
// Keeping this with the app also enables sync in GitHub Pages builds.
export const projectConfig = {
  apiKey: 'AIzaSyCRIMEyrqkMLIb9R3CZxEX-y6kiHdI4YTg',
  authDomain: 'puff-tracker-7781e.firebaseapp.com',
  projectId: 'puff-tracker-7781e',
  appId: '1:1066620439345:web:b5827ce32a1702222c3e10',
}

// Never send journal records to the built-in project when a different
// project's configuration is incomplete.
export function resolveProject(overrides: Partial<typeof projectConfig>) {
  const config = {
    apiKey: overrides.apiKey?.trim() ?? '',
    authDomain: overrides.authDomain?.trim() ?? '',
    projectId: overrides.projectId?.trim() ?? '',
    appId: overrides.appId?.trim() ?? '',
  }
  const values = Object.values(config)
  if (!values.some(Boolean)) return projectConfig
  return values.every(Boolean) ? config : null
}
