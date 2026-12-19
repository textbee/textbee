// A new account sees no community invitation and no sidebar upgrade link until
// it has finished setup or is a few days old. The upgrade banner does not wait.
export const NEW_ACCOUNT_QUIET_DAYS = 3

type QuietUser = {
  createdAt?: string | Date
  onboarding?: { completedAt?: string | Date | null }
}

export function isNewAccountQuiet(
  user: QuietUser | undefined,
  now: number = Date.now()
): boolean {
  // Unknown accounts stay quiet until the answer is in
  if (!user) return true
  if (user.onboarding?.completedAt) return false
  const created = user.createdAt ? new Date(user.createdAt).getTime() : NaN
  if (Number.isNaN(created)) return false
  return now - created < NEW_ACCOUNT_QUIET_DAYS * 24 * 60 * 60 * 1000
}
