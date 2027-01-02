// Message limits and the percent of them. Pure, and mirrored outside this
// repository. Billing uses these same functions, and the cases are in
// notice-cases.json, so a notice never shows another number than the billing page.

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * True once a renewal has stayed unpaid past the grace period. The subscription
 * keeps its plan; only the message limits change. Needs both the status and the
 * date, so one stale field cannot limit a paid account. No grace period set
 * means there is never a hold.
 */
export function isOnPaymentHold(input: {
  status?: string | null
  pastDueAt?: Date | string | null
  planName?: string | null
  graceDays: number | null
  now: Date
}): boolean {
  const { status, pastDueAt, planName, graceDays, now } = input
  if (graceDays === null || !pastDueAt || status !== 'past_due') return false
  if (!planName || planName === 'free' || planName.startsWith('custom')) {
    return false
  }
  const since = new Date(pastDueAt).getTime()
  return Number.isFinite(since) && now.getTime() - since >= graceDays * DAY_MS
}

/**
 * A limit during a payment hold: the free plan's, but never looser than the one
 * already set on the account. -1 is unlimited.
 */
export function holdLimit(own: number, free: number): number {
  if (typeof free !== 'number') return own
  if (typeof own !== 'number' || own === -1) return free
  return free === -1 ? own : Math.min(own, free)
}

export function percentOfLimit(limit: number, used: number): number {
  return limit === -1 ? 0 : Math.round((used / limit) * 100)
}

export interface PlanUsage {
  planPercent: number
  limitReached: boolean
  /** At most 99 below the limit, because 299 of 300 rounds to 100. */
  shownPercent: number
}

/** A limit of 0 is always reached. -1 is unlimited. */
export function planUsage(limit: number, used: number): PlanUsage {
  const percent = limit === 0 ? 100 : percentOfLimit(limit, used)
  const planPercent = Number.isFinite(percent) ? percent : 0
  const limitReached = typeof limit === 'number' && limit >= 0 && used >= limit
  return {
    planPercent,
    limitReached,
    shownPercent: limitReached ? planPercent : Math.min(planPercent, 99),
  }
}
