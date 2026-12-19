// Builds the live values of text-values.ts from account data. Pure, and mirrored
// outside this repository. The texts are the same as in the dashboard's built-in
// messages.

import { cleanText } from './text-values'

const DAY_MS = 24 * 60 * 60 * 1000
const DELETION_WINDOW_DAYS = 30

// ---------- devices ----------

export interface VersionedDevice {
  name?: string | null
  brand?: string | null
  model?: string | null
  appVersionCode?: number | null
  appVersionInfo?: { versionCode?: number | null } | null
}

/** The build the phone last reported wins over the one it registered with. */
const versionCodeOf = (device: VersionedDevice): number | undefined => {
  const reported = device.appVersionInfo?.versionCode
  if (typeof reported === 'number') return reported
  return typeof device.appVersionCode === 'number'
    ? device.appVersionCode
    : undefined
}

export function outdatedDevices<T extends VersionedDevice>(
  devices: T[],
  latestVersionCode: number,
): T[] {
  return devices.filter((device) => versionCodeOf(device) < latestVersionCode)
}

/**
 * Custom name first, hardware in brackets: "Office phone (Samsung SM-A515F)".
 * Never empty.
 */
export function deviceName(device: VersionedDevice): string {
  const brand = cleanText(device.brand)
  const hardware = `${brand} ${cleanText(device.model)}`.trim()
  const custom = cleanText(device.name)
  if (!custom || custom === hardware) return hardware || 'Your device'
  return hardware ? `${custom} (${hardware})` : custom
}

/** Up to 3 names, then "and 2 more devices". */
export function deviceNames(devices: VersionedDevice[]): string {
  const names = devices.slice(0, 3).map(deviceName)
  const more = devices.length - names.length
  const named =
    names.length < 2
      ? names.join('')
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  return more > 0
    ? `${named} and ${more} more device${more > 1 ? 's' : ''}`
    : named
}

export interface OfflineDevice extends VersionedDevice {
  enabled?: boolean | null
  offlineAlert?: {
    since?: Date | string | null
    channels?: string[] | null
  } | null
}

const offlineSinceOf = (device: OfflineDevice): number =>
  device.offlineAlert?.since
    ? new Date(device.offlineAlert.since).getTime()
    : NaN

/**
 * Devices with an open offline alert that was sent to the dashboard, the one
 * offline longest first. An episode that sent nothing does not count, and
 * neither does a device that is turned off.
 */
export function offlineDevices<T extends OfflineDevice>(devices: T[]): T[] {
  return devices
    .filter(
      (device) =>
        device.enabled === true &&
        Number.isFinite(offlineSinceOf(device)) &&
        (device.offlineAlert?.channels ?? []).includes('inApp'),
    )
    .sort((a, b) => offlineSinceOf(a) - offlineSinceOf(b))
}

/** "2.9.0 (build 20)", or what is known of it. */
export function appVersionLabel(
  versionName?: string | null,
  versionCode?: number | null,
): string | undefined {
  const name = versionName?.trim()
  const build =
    typeof versionCode === 'number' ? `build ${versionCode}` : undefined
  if (name && build) return `${name} (${build})`
  return name || build
}

// ---------- account ----------

/** "in 5 days." or "very soon." */
export function deletionIn(requestedAt: Date | string, now: Date): string {
  const deletesAt =
    new Date(requestedAt).getTime() + DELETION_WINDOW_DAYS * DAY_MS
  const days = Math.max(0, Math.ceil((deletesAt - now.getTime()) / DAY_MS))
  return days > 0 ? `in ${days} day${days === 1 ? '' : 's'}.` : 'very soon.'
}

// ---------- promotion ----------

/** The Pro plan with its live promotion. Prices are in cents. */
export interface PromotedPlan {
  monthlyPrice?: number | null
  yearlyPrice?: number | null
  promotion?: {
    label: string
    percentOff: number
    endsAt: string | null
    duration: 'once' | 'repeating' | 'forever'
    durationInMonths: number | null
    monthlyPrice: number | null
    yearlyPrice: number | null
  } | null
}

export interface PromotionTexts {
  headline: string
  detail: string
  line: string
  button: string
  /** What a checkout from the notice sells. */
  interval: 'monthly' | 'yearly'
}

/** In Pacific time, the zone a promotion ends in. */
function promotionEnd(endsAt: string | null): string | undefined {
  if (!endsAt) return undefined
  const at = new Date(endsAt)
  if (Number.isNaN(at.getTime())) return undefined
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'America/Los_Angeles',
  }).format(at)
}

function promotionTerm(
  duration: string,
  months: number | null | undefined,
): string {
  if (duration === 'once') return 'on the first payment'
  if (duration !== 'repeating') return ''
  if (!months || months < 1) return 'for a limited time'
  return `for ${months} ${months === 1 ? 'month' : 'months'}`
}

const isPrice = (cents: number | null | undefined): cents is number =>
  typeof cents === 'number' && cents > 0

/** 0 with a discount of 100 percent. */
const isSalePrice = (cents: number | null | undefined): cents is number =>
  typeof cents === 'number' && cents >= 0

const dollars = (cents: number): string => `$${(cents / 100).toFixed(2)}`

/** The texts of a live Pro promotion, or null when there is none to show. */
export function promotionTexts(
  plan: PromotedPlan | null | undefined,
): PromotionTexts | null {
  const promotion = plan?.promotion
  if (!promotion || !(promotion.percentOff > 0) || !promotion.label) return null
  const yearlySale = isSalePrice(promotion.yearlyPrice)
  if (!yearlySale && !isSalePrice(promotion.monthlyPrice)) return null

  // The price line needs a list price next to the sale price.
  const yearly = yearlySale && isPrice(plan.yearlyPrice)
  const sale = yearly ? promotion.yearlyPrice : promotion.monthlyPrice
  const list = yearly ? plan.yearlyPrice : plan.monthlyPrice
  const term = promotionTerm(promotion.duration, promotion.durationInMonths)
  const end = promotionEnd(promotion.endsAt)
  const offer = `${promotion.label}: ${promotion.percentOff}% off Pro`
  const until = end ? ` until ${end}` : ''
  const ends = end ? ` Ends ${end}.` : ''
  const price =
    isSalePrice(sale) && isPrice(list)
      ? `Pro is ${dollars(sale)} a ${yearly ? 'year' : 'month'} instead of ${dollars(list)}, ${
          term || 'for as long as you stay subscribed'
        }. `
      : ''

  return {
    headline: term ? `${offer}, ${term}` : `${offer}${until}`,
    detail: `${price}Applied at checkout.${term ? ends : ''}`,
    line: term ? `${offer}, ${term}.${ends}` : `${offer}${until}.`,
    button: `Get ${promotion.percentOff}% off`,
    interval: yearlySale ? 'yearly' : 'monthly',
  }
}
