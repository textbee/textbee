import { deriveBillingState } from '@/lib/billing'
import { PLAN_TIERS } from '@/lib/plans'
import type { Plan, Subscription } from '@/lib/api'

// Same limits as the API (POST /gateway/templates). MAX_TEMPLATES applies
// when the plan sets no template limit.
export const MAX_TEMPLATES = 1000
export const MAX_TEMPLATE_NAME = 60
export const MAX_TEMPLATE_BODY = 1600

export const TEMPLATES_PATH = '/dashboard/messaging/templates'

// Rows per request on the Templates tab and in the picker
export const TEMPLATES_PAGE_SIZE = 25
export const PICKER_PAGE_SIZE = 20

export const EMPTY_TEMPLATES_TEXT =
  'No templates yet. Save a message as a template to reuse it.'

// No upgrade wording: an account at this cap already has no plan limit
export const LIMIT_REACHED_TEXT = `You have reached the maximum of ${MAX_TEMPLATES.toLocaleString('en-US')} templates. Delete a template or contact support@textbee.dev.`

export const BILLING_PATH = '/dashboard/account/billing'

const templatesWord = (count: number) => (count === 1 ? 'template' : 'templates')

/**
 * The most templates the account can hold, from usage.templateLimit. Absent
 * or -1 means the plan sets no limit, so the account cap applies.
 */
export function templateCap(limit: number | undefined) {
  return limit === undefined || limit === -1
    ? { cap: MAX_TEMPLATES, planLimit: false }
    : { cap: limit, planLimit: true }
}

/** "1 of 1 template", or "3 templates" when the plan sets no limit. */
export function templateCountLabel(count: number, limit: number | undefined) {
  const { cap, planLimit } = templateCap(limit)
  return planLimit
    ? `${count} of ${cap} ${templatesWord(cap)}`
    : `${count} ${templatesWord(count)}`
}

/**
 * Why a new template cannot be saved, and what to do instead. Upgrade
 * wording only when a bigger self-serve plan exists. An account over the
 * limit after a plan change keeps its templates, so the text says so and
 * names how many to delete before a new one fits.
 */
export function limitReachedText(
  count: number,
  limit: number | undefined,
  canUpgrade: boolean
) {
  const { cap, planLimit } = templateCap(limit)
  if (!planLimit) return LIMIT_REACHED_TEXT
  const allows = `Your plan allows up to ${cap} ${templatesWord(cap)} and you have ${count}.`
  // With a limit of 0, deleting never makes room
  if (cap === 0) {
    const works = count ? ' They all still work.' : ''
    return canUpgrade
      ? `${allows}${works} To add one, upgrade your plan.`
      : `${allows}${works} To add one, contact support@textbee.dev for a higher limit.`
  }
  if (count > cap) {
    const toDelete = count - cap + 1
    return canUpgrade
      ? `${allows} They all still work. To add a new one, upgrade your plan or delete ${toDelete}.`
      : `${allows} They all still work. To add a new one, delete ${toDelete} or contact support@textbee.dev for a higher limit.`
  }
  return canUpgrade
    ? `${allows} Upgrade your plan to save more, or delete one you no longer need.`
    : `${allows} Delete a template or contact support@textbee.dev for a higher limit.`
}

/** "12 / 60", with a thousands separator for the body limit. */
export function countLabel(length: number, max: number): string {
  return `${length.toLocaleString('en-US')} / ${max.toLocaleString('en-US')}`
}

/** "Used 3 times", or "Not used yet". */
export function usageLabel(useCount: number): string {
  if (!useCount) return 'Not used yet'
  return `Used ${useCount.toLocaleString('en-US')} ${useCount === 1 ? 'time' : 'times'}`
}

/**
 * Whether a bigger self-serve plan allows more templates than this limit,
 * the same rule as the API. Until the plans load, no upgrade is offered.
 */
export function templateUpgradeAvailable(
  subscription: Subscription | undefined,
  plans: Plan[] | undefined,
  limit: number | undefined
): boolean {
  const { cap, planLimit } = templateCap(limit)
  if (!planLimit) return false
  const { upgradeTier } = deriveBillingState(subscription)
  if (!upgradeTier) return false
  const bigger = PLAN_TIERS.slice(PLAN_TIERS.indexOf(upgradeTier)).map((tier) => tier.id)
  return (plans ?? []).some((plan) => {
    if (!bigger.includes(plan.name?.toLowerCase() ?? '')) return false
    const allows = plan.templateLimit ?? -1
    return allows === -1 || allows > cap
  })
}
