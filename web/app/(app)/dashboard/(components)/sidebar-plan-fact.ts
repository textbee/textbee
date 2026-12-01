import type { Plan, SubscriptionUsage } from '@/lib/api/types'
import { checkoutPath, findPlanTier } from '@/lib/plans'

export type PlanFactKind = 'devices' | 'monthly' | 'daily'
export type PlanFactTone = 'normal' | 'warning' | 'destructive'

export const SIDEBAR_CHECKOUT_SOURCE = 'app_sidebar'

// A limit counts as nearly full from this percentage
export const ALERT_PERCENT = 80

export type PlanFactInput = {
  planName?: string | null
  usage: SubscriptionUsage
  // Enabled devices; undefined when unknown
  activeDevices?: number
  plans?: Plan[]
  // Page load counter that picks the free plan's fact
  rotation: number
  // New account: no link unless a limit is nearly full
  quiet: boolean
}

export type PlanFact = {
  kind: PlanFactKind
  label: string
  value: string
  used: number
  // Undefined for an unlimited value: no bar
  limit?: number
  // Free devices: slot count and how many are in use
  slots?: { total: number; filled: number }
  tone: PlanFactTone
  line?: string
  link?: { label: string; href: string }
}

type Measure = { kind: PlanFactKind; used: number; limit?: number }

const LABELS: Record<PlanFactKind, string> = {
  devices: 'Devices',
  monthly: 'SMS this month',
  daily: 'SMS today',
}

const format = (n: number) => n.toLocaleString('en-US')

const finite = (limit: number | undefined): limit is number =>
  typeof limit === 'number' && limit > 0

const percentOf = ({ used, limit }: Measure) =>
  finite(limit) ? (used / limit) * 100 : 0

const toneOf = (percent: number): PlanFactTone =>
  percent >= 100 ? 'destructive' : percent >= ALERT_PERCENT ? 'warning' : 'normal'

const planKey = (name: string | null | undefined) => name?.trim().toLowerCase() || 'free'

function statusSentence(measure: Measure): string {
  const left = Math.max(0, (measure.limit ?? 0) - measure.used)
  const full = percentOf(measure) >= 100
  if (measure.kind === 'monthly') {
    return full ? 'Monthly limit reached.' : `${format(left)} left this month.`
  }
  if (measure.kind === 'daily') {
    return full ? 'Daily limit reached.' : `${format(left)} left today.`
  }
  return full ? 'Device limit reached.' : `${format(left)} device ${left === 1 ? "slot" : "slots"} left.`
}

// What the next plan gives for this fact, or undefined without its numbers
function nextPlanSentence(
  kind: PlanFactKind,
  name: string,
  next: Plan | undefined,
  { alert, dailyCapped }: { alert: boolean; dailyCapped: boolean }
): string | undefined {
  if (!next) return undefined
  if (kind === 'devices') {
    if (next.deviceLimit === -1) return `${name} has no device limit.`
    return finite(next.deviceLimit) ? `${name} connects ${format(next.deviceLimit)}.` : undefined
  }
  if (kind === 'daily') {
    if (next.dailyLimit === -1) return `${name} has no daily cap.`
    return finite(next.dailyLimit) ? `${name} sends ${format(next.dailyLimit)} a day.` : undefined
  }
  if (next.monthlyLimit === -1) return `${name} has no monthly cap.`
  if (!finite(next.monthlyLimit)) return undefined
  const noDailyCap = !alert && dailyCapped && next.dailyLimit === -1 ? ', no daily cap' : ''
  return `${name} sends ${format(next.monthlyLimit)}${noDailyCap}.`
}

function valueOf({ used, limit }: Measure): string {
  return finite(limit) ? `${format(used)} of ${format(limit)}` : format(used)
}

/** Which plan fact the sidebar shows, or null when there is nothing to show. */
export function pickPlanFact(input: PlanFactInput): PlanFact | null {
  const { usage, activeDevices, plans, rotation, quiet } = input
  const key = planKey(input.planName)
  const isFree = key === 'free'
  const isPro = key === 'pro'

  const monthly: Measure = {
    kind: 'monthly',
    used: usage.processedSmsLastMonth ?? 0,
    limit: usage.monthlyLimit,
  }
  const daily: Measure = { kind: 'daily', used: usage.processedSmsToday ?? 0, limit: usage.dailyLimit }
  const devices: Measure | undefined =
    activeDevices === undefined
      ? undefined
      : { kind: 'devices', used: activeDevices, limit: usage.deviceLimit }

  // Free devices is full by design, so it never counts as an alert
  const watched: Measure[] = isFree
    ? [monthly, daily]
    : isPro
      ? [monthly, daily, ...(devices ? [devices] : [])]
      : [monthly]
  const alert = watched
    .filter((m) => finite(m.limit) && percentOf(m) >= ALERT_PERCENT)
    .sort((a, b) => percentOf(b) - percentOf(a))[0]

  const nextTier = findPlanTier(isFree ? 'pro' : isPro ? 'scale' : undefined)
  const nextPlan = nextTier && plans?.find((p) => planKey(p.name) === nextTier.id)

  // Scale and custom plans never get a link; a payment hold has its own alert
  const linkAllowed = !!nextTier && !usage.paymentHold && (alert ? true : isFree && !quiet)

  let measure: Measure
  if (alert) {
    measure = alert
  } else if (isFree) {
    const choices: Measure[] = [
      ...(devices && finite(devices.limit) ? [devices] : []),
      ...(finite(monthly.limit) ? [monthly] : []),
      ...(finite(daily.limit) && daily.used > 0 ? [daily] : []),
    ]
    if (choices.length === 0) return null
    const index = Math.abs(Math.trunc(rotation)) % choices.length
    measure = choices[index]
  } else {
    measure = monthly
  }

  const percent = percentOf(measure)
  const tone = alert ? toneOf(percent) : 'normal'
  const next =
    linkAllowed && nextTier
      ? nextPlanSentence(measure.kind, nextTier.name, nextPlan, {
          alert: !!alert,
          dailyCapped: finite(daily.limit),
        })
      : undefined
  const line = [alert ? statusSentence(measure) : undefined, next].filter(Boolean).join(' ')

  const fact: PlanFact = {
    kind: measure.kind,
    label: LABELS[measure.kind],
    value: valueOf(measure),
    used: measure.used,
    limit: finite(measure.limit) ? measure.limit : undefined,
    tone,
    ...(line && { line }),
  }

  if (isFree && measure.kind === 'devices' && finite(measure.limit)) {
    const nextDevices = nextPlan?.deviceLimit
    const total = Math.max(measure.limit, finite(nextDevices) ? nextDevices : 0)
    fact.slots = { total, filled: Math.min(measure.used, total) }
  }

  if (linkAllowed && nextTier) {
    fact.link = {
      label: `Upgrade to ${nextTier.name}`,
      href: checkoutPath(nextTier.id, undefined, SIDEBAR_CHECKOUT_SOURCE),
    }
  }

  return fact
}
