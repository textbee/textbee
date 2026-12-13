import { createHash } from 'crypto'

// Who gets the new notification system. Pure, and mirrored outside this
// repository, also in Python. The cases are in notice-cases.json.

/** own: on the list of own accounts. new and old: the two sides of a rollout. */
export type NoticeGroup = 'own' | 'new' | 'old'

export interface RolloutSettings {
  engineEnabled?: boolean
  engineEnabledForUserIds?: string[] | null
  rollout?: { percent?: number } | null
}

/** 0 to 99, always the same for one account. */
export function rolloutBucket(accountId: string): number {
  const hash = createHash('sha256')
    .update(`notices-v1:${accountId}`)
    .digest('hex')
  return parseInt(hash.slice(0, 8), 16) % 100
}

const percentOf = (settings: RolloutSettings): number => {
  const percent = settings.rollout?.percent
  return typeof percent === 'number' && percent > 0 ? percent : 0
}

/** Everybody but the old group gets the new system. */
export function accountGroup(
  settings: RolloutSettings,
  accountId: string,
): NoticeGroup {
  if ((settings.engineEnabledForUserIds ?? []).includes(accountId)) return 'own'
  if (settings.engineEnabled === true) return 'new'
  return rolloutBucket(accountId) < percentOf(settings) ? 'new' : 'old'
}

/** The group to store with a checkout. Undefined while no rollout runs. */
export function checkoutGroup(
  settings: RolloutSettings,
  accountId: string,
): NoticeGroup | undefined {
  const runs = settings.engineEnabled === true || percentOf(settings) > 0
  return runs ? accountGroup(settings, accountId) : undefined
}
