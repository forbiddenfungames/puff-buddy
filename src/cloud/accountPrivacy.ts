export async function eraseWithReauthentication(steps: {
  verify: () => Promise<unknown>
  sameUser: () => boolean
  erase: () => Promise<boolean>
  removeLogin: () => Promise<void>
}) {
  await steps.verify()
  if (!steps.sameUser()) throw new Error('Your account changed. Please sign in again.')
  if (!(await steps.erase()))
    throw new Error('Account deletion did not finish. Check your connection and retry Delete account.')
  if (!steps.sameUser()) throw new Error('Your account changed. Sign back in to finish account deletion.')
  try {
    await steps.removeLogin()
  } catch {
    throw new Error('Cloud records were erased. Retry Delete account to finish removing the sign-in.')
  }
}
