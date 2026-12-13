import {
  audienceCouldPass,
  evaluateCondition,
  evaluateWhen,
  referencedAttributes,
  whenCouldPass,
} from './condition-evaluator'
import { isInAudienceShare } from './rollout'
import {
  fillLink,
  fillText,
  TextValues,
  textValueNames,
  usesVolatileValue,
} from './text-values'
import {
  ConditionNode,
  EvaluationContext,
  FilterReason,
  NodeTrace,
  UNKNOWN_FACT,
} from './types'

// Pure. The single entry point for turning a set of candidate notifications plus
// one account's history into the finished, ordered list the dashboard renders.
// page-limits.ts then decides what one page shows. Mirrored outside this repository so a preview and this feed can
// never disagree, and covered end to end by conformance-cases.ts.

export type NotificationKind = 'system' | 'campaign'
export type Placement = 'tile' | 'modal'
export type DismissMode = 'permanent' | 'snooze'
export type ActionType =
  | 'link'
  | 'checkout'
  | 'payment_portal'
  | 'verify_email'
  | 'snooze'
  | 'done'
/** When another variant can be picked: per page load, per UTC day, or never. */
export type Rotation = 'load' | 'day' | 'account'
export type CheckoutPlan = 'pro' | 'scale'
export type CheckoutInterval = 'monthly' | 'yearly'
export const CHECKOUT_INTERVALS: CheckoutInterval[] = ['monthly', 'yearly']

export interface VariantAction {
  label: string
  /** Absent means link. */
  type?: ActionType
  href?: string
  style?: string
  target?: string
  trackAs?: string
  icon?: string
  /** For checkout. */
  plan?: CheckoutPlan
  /** For checkout. A live promotion for the plan decides before it. */
  interval?: CheckoutInterval
  /** For snooze. */
  hours?: number
  closeOnClick?: boolean
}

export interface Variant {
  id: string
  weight?: number
  title: string
  body?: string
  actions?: VariantAction[]
  /** Absent means always allowed. */
  when?: ConditionNode | null
}

export interface DismissRule {
  enabled?: boolean
  mode?: DismissMode
  snoozeHours?: number
  requireSeconds?: number
}

export interface FrequencyRule {
  maxImpressionsPerUser?: number
  minHoursBetweenImpressions?: number
  maxImpressionsTotal?: number
  /** 0 to 1: how often a page load shows the record. */
  chance?: number
}

export interface Candidate {
  id: string
  key: string
  kind: NotificationKind
  placement: Placement
  tone: string
  renderer?: string
  priority?: number
  weight?: number
  group?: string | null
  audience?: ConditionNode | null
  /** Share of the matching accounts, 0 to 100. Absent means all. */
  audiencePercent?: number
  schedule?: { startsAt?: Date | null; endsAt?: Date | null } | null
  dismiss?: DismissRule | null
  frequency?: FrequencyRule | null
  variants: Variant[]
  /** Absent means load. */
  rotate?: Rotation
  icon?: string
  size?: string
  sticky?: boolean
  embedUrl?: string
  imageUrl?: string
  /** Dashboard paths. A * at the end matches everything below. */
  pages?: string[]
  showAfterSeconds?: number
  /** All-account totals, for maxImpressionsTotal. */
  stats?: { impressions?: number } | null
  createdAt?: Date | null
}

export interface AccountState {
  notificationId: string
  impressions?: number
  lastSeenAt?: Date | null
  clickedAt?: Date | null
  dismissedAt?: Date | null
  snoozedUntil?: Date | null
  /** Closed for good by a done action. */
  doneAt?: Date | null
}

export interface SelectionSettings {
  /** System tiles show also when the limit of tiles is reached. */
  systemBypassesCap?: boolean
  /** 0 turns pop-ups off. Then none is served, so none takes a group. */
  maxModalsPerLoad?: number
}

export interface SelectionInput {
  candidates: Candidate[]
  /**
   * Null when they could not be read. Then only a record on screen now, or one
   * that no close or view can hide, is served.
   */
  states: AccountState[] | null
  /** Ids of records that this account may have closed, but we could not read it. */
  maybeClosed?: string[]
  settings: SelectionSettings
  /** Account-level attributes. The state group is added per candidate. */
  baseContext: EvaluationContext
  now: Date
  /** Stable per account and page load, so a refetch never changes the copy. */
  seed: string
  /** For audiencePercent, and for a rotation per day or per account. */
  accountId: string
  /** Values for the tokens in texts and links. See text-values.ts. */
  values?: TextValues
  /** Names of the values whose lookup failed. */
  failedValues?: string[]
  /** Ids on screen now. The frequency rules do not apply to them. */
  showing?: string[]
  /** The billing interval a promotion sells, per plan. */
  checkoutIntervals?: Partial<Record<CheckoutPlan, CheckoutInterval>>
}

export interface ServedNotification {
  id: string
  key: string
  kind: NotificationKind
  placement: Placement
  tone: string
  renderer: string
  rank: number
  variantId: string
  title: string
  body?: string
  actions: VariantAction[]
  dismissible: boolean
  dismissAfterSeconds?: number
  /** ISO dates for the {{name}} tokens the dashboard prints. */
  values?: Record<string, string>
  icon?: string
  size?: string
  sticky?: boolean
  embedUrl?: string
  imageUrl?: string
  pages?: string[]
  showAfterSeconds?: number
  /** Shows also when the limit of tiles is reached. */
  skipsLimit?: boolean
  /** One page shows only the first of a group. */
  group?: string
  /** Holds a value that gets old fast, so do not show a stored copy. */
  volatile?: boolean
}

export interface FilteredNotification {
  id: string
  key: string
  reason: FilterReason
  detail?: string
  trace?: NodeTrace
}

export interface SelectionResult {
  served: ServedNotification[]
  filtered: FilteredNotification[]
  /** Ids of the filtered records that only a failed lookup left out. */
  uncertain: string[]
}

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** The only site a pop-up can show inside itself. */
export const EMBED_URL_PREFIX = 'https://docs.google.com/forms/'

/**
 * The most records one feed holds. Well above what one page shows, because the
 * feed has the records of every page.
 */
export const MAX_SERVED = 50

/** What a set of records needs to know about one account. */
export interface RequiredFacts {
  /** Attributes of audiences and variant conditions. */
  attributes: Set<string>
  /** Names of the live values in texts and links. */
  values: Set<string>
}

export function requiredFacts(candidates: Candidate[]): RequiredFacts {
  const attributes = new Set<string>()
  const values = new Set<string>()
  for (const candidate of candidates) {
    for (const key of referencedAttributes(candidate.audience)) {
      attributes.add(key)
    }
    const texts = [candidate.embedUrl]
    for (const variant of candidate.variants ?? []) {
      if (!variant) continue
      for (const key of referencedAttributes(variant.when)) attributes.add(key)
      texts.push(variant.title, variant.body)
      for (const action of variant.actions ?? []) {
        texts.push(action.label, action.href)
        // A promotion decides the interval of the checkout.
        if (action.type === 'checkout' && action.plan === 'pro') {
          attributes.add('promo.proActive')
        }
      }
    }
    for (const text of texts) {
      for (const name of textValueNames(text)) values.add(name)
    }
  }
  return { attributes, values }
}

const UNKNOWN_STATE: EvaluationContext = {
  'state.impressions': UNKNOWN_FACT,
  'state.daysSinceLastImpression': UNKNOWN_FACT,
  'state.wasDismissed': UNKNOWN_FACT,
  'state.wasClicked': UNKNOWN_FACT,
}

/** noticeHistory of an account whose states could not be read. */
export const UNKNOWN_HISTORY: EvaluationContext = {
  'notices.dismissed': UNKNOWN_FACT,
  'notices.clicked': UNKNOWN_FACT,
}

/** The notices.* attributes: what this account did with any notification. */
export function noticeHistory(
  states: Array<{
    key: string
    clickedAt?: Date | null
    dismissedAt?: Date | null
    doneAt?: Date | null
  }>,
): EvaluationContext {
  return {
    'notices.dismissed': states
      .filter((state) => state.dismissedAt || state.doneAt)
      .map((state) => state.key),
    'notices.clicked': states
      .filter((state) => state.clickedAt)
      .map((state) => state.key),
  }
}

const isClosable = (candidate: Candidate): boolean =>
  candidate.dismiss?.enabled === true

/** A snooze without hours could not be stored, so the X button would fail. */
const hasCloseButton = (candidate: Candidate): boolean =>
  isClosable(candidate) &&
  (candidate.dismiss.mode !== 'snooze' || candidate.dismiss.snoozeHours > 0)

// xmur3 then mulberry32. Plain integer maths so the two repos produce identical
// sequences; Math.random would make the copy flicker between refetches, which is
// a real defect in the banners this replaces.
function seededUnit(input: string): number {
  let h = 1779033703 ^ input.length
  for (let i = 0; i < input.length; i += 1) {
    h = Math.imul(h ^ input.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  let a = (h ^= h >>> 16) >>> 0
  a |= 0
  a = (a + 0x6d2b79f5) | 0
  let t = Math.imul(a ^ (a >>> 15), 1 | a)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  const unit = ((t ^ (t >>> 14)) >>> 0) / 4294967296
  // Never exactly 0, so the weighted key below cannot collapse to 0 for every
  // weight and destroy the ordering.
  return unit === 0 ? Number.MIN_VALUE : unit
}

const asTime = (value: Date | null | undefined): number | null =>
  value === null || value === undefined ? null : new Date(value).getTime()

const daysBetween = (from: number, to: number): number =>
  Math.floor((to - from) / DAY_MS)

function stateContext(
  candidate: Candidate,
  state: AccountState | undefined,
  now: number,
): EvaluationContext {
  const lastSeen = asTime(state?.lastSeenAt)
  return {
    'state.impressions': state?.impressions ?? 0,
    'state.daysSinceLastImpression':
      lastSeen === null ? undefined : daysBetween(lastSeen, now),
    'state.wasDismissed':
      isClosable(candidate) && Boolean(state?.dismissedAt || state?.doneAt),
    'state.wasClicked': Boolean(state?.clickedAt),
  }
}

/**
 * Efraimidis-Spirakis weighted sampling: key = u ** (1 / weight), taken in
 * descending order, gives a weighted random permutation rather than a mere
 * weighted pick, which is what a rotation among equal-priority records needs.
 */
function weightedKey(seed: string, id: string, weight: number): number {
  const w = weight > 0 ? weight : 0.0001
  return Math.pow(seededUnit(`${seed}:${id}`), 1 / w)
}

function pickVariant<T extends Variant>(
  candidate: Candidate,
  variants: T[],
  seed: string,
): T | undefined {
  if (!variants.length) return undefined
  if (variants.length === 1) return variants[0]

  const weights = variants.map((v) =>
    typeof v.weight === 'number' && v.weight > 0 ? v.weight : 1,
  )
  const total = weights.reduce((sum, w) => sum + w, 0)
  let cursor = seededUnit(`${seed}:variant:${candidate.id}`) * total
  for (let i = 0; i < variants.length; i += 1) {
    cursor -= weights[i]
    if (cursor <= 0) return variants[i]
  }
  return variants[variants.length - 1]
}

interface FilledVariant extends Variant {
  actions: VariantAction[]
  values: Record<string, string>
  volatile: boolean
}

/** Null when a live value is missing, so the variant cannot be used. */
function fillVariant(
  variant: Variant,
  input: SelectionInput,
): FilledVariant | null {
  const known = input.values ?? {}
  const dates: Record<string, string> = {}
  let missing = false

  const text = (template: string, formatted = false): string => {
    const filled = fillText(template, known, { formatted })
    if (!filled) missing = true
    Object.assign(dates, filled?.dates)
    return filled?.text ?? ''
  }

  const title = text(variant.title)
  const body = variant.body ? text(variant.body, true) : variant.body
  // Never drop one: the dashboard sends back its position.
  const actions = (variant.actions || []).map((action): VariantAction => {
    const served: VariantAction = { ...action, label: text(action.label) }
    if (action.href) {
      served.href = fillLink(action.href, known) ?? undefined
      if (served.href === undefined) missing = true
    }
    const interval =
      action.type === 'checkout'
        ? (input.checkoutIntervals?.[action.plan] ?? action.interval)
        : undefined
    if (CHECKOUT_INTERVALS.includes(interval)) served.interval = interval
    else delete served.interval
    return served
  })

  if (missing) return null
  const volatile = [
    variant.title,
    variant.body,
    ...(variant.actions || []).flatMap((each) => [each.label, each.href]),
  ].some(usesVolatileValue)
  return { ...variant, title, body, actions, values: dates, volatile }
}

function rotationSeed(candidate: Candidate, input: SelectionInput): string {
  if (candidate.rotate === 'account') return input.accountId
  if (candidate.rotate === 'day') {
    return `${input.accountId}:${input.now.toISOString().slice(0, 10)}`
  }
  return input.seed
}

function embedUrl(candidate: Candidate, values?: TextValues): string | undefined {
  if (candidate.placement !== 'modal' || !candidate.embedUrl) return undefined
  const url = fillLink(candidate.embedUrl, values)
  return url?.startsWith(EMBED_URL_PREFIX) ? url : undefined
}

function imageUrl(candidate: Candidate): string | undefined {
  return candidate.placement === 'modal' &&
    candidate.imageUrl?.startsWith('https://')
    ? candidate.imageUrl
    : undefined
}

/** Whether a close or an earlier view can hide the record. */
const dependsOnState = (candidate: Candidate): boolean =>
  isClosable(candidate) ||
  typeof candidate.frequency?.maxImpressionsPerUser === 'number' ||
  typeof candidate.frequency?.minHoursBetweenImpressions === 'number'

// Whether the record would be served if the failed lookups gave the right facts.
// The group and the limit of the feed are not looked at: they apply later.
function couldShow(
  candidate: Candidate,
  state: AccountState | undefined,
  audience: NodeTrace,
  context: EvaluationContext,
  input: SelectionInput,
): boolean {
  const now = input.now.getTime()
  if (
    !audienceCouldPass(audience) ||
    !isInShare(candidate, input) ||
    scheduleReason(candidate, now) ||
    accountReason(candidate, state, input)
  ) {
    return false
  }
  const values = { ...input.values }
  for (const name of input.failedValues ?? []) values[name] ??= ''
  return (candidate.variants || []).some(
    (each) =>
      each &&
      whenCouldPass(each.when, context) &&
      fillVariant(each, { ...input, values }) !== null,
  )
}

const isInShare = (candidate: Candidate, input: SelectionInput): boolean =>
  typeof candidate.audiencePercent !== 'number' ||
  isInAudienceShare(candidate.key, input.accountId, candidate.audiencePercent)

const isShowing = (candidate: Candidate, input: SelectionInput): boolean =>
  (input.showing ?? []).includes(String(candidate.id))

type Block = { reason: FilterReason; detail?: string } | null

/** Record-level: applies to every account, so it is reported before audience. */
function scheduleReason(candidate: Candidate, now: number): Block {
  const startsAt = asTime(candidate.schedule?.startsAt)
  const endsAt = asTime(candidate.schedule?.endsAt)
  if (startsAt !== null && startsAt > now) {
    return { reason: 'out_of_schedule', detail: 'Starts later.' }
  }
  if (endsAt !== null && endsAt < now) {
    return { reason: 'out_of_schedule', detail: 'Already ended.' }
  }
  return null
}

/** This account closed the record, for good or for a while. */
function closedReason(
  candidate: Candidate,
  state: AccountState | undefined,
  now: number,
): Block {
  // Marks from a time when the record could be closed do not count.
  if (!isClosable(candidate)) return null
  if (state?.doneAt) {
    return { reason: 'dismissed', detail: 'Closed for good by this account.' }
  }
  const snoozedUntil = asTime(state?.snoozedUntil)
  if (snoozedUntil !== null && snoozedUntil > now) {
    return { reason: 'snoozed', detail: 'Snoozed by this account.' }
  }
  if (state?.dismissedAt && candidate.dismiss?.mode !== 'snooze') {
    return { reason: 'dismissed', detail: 'Dismissed by this account.' }
  }
  return null
}

/** How often the record may start to show. */
function frequencyReason(
  candidate: Candidate,
  state: AccountState | undefined,
  now: number,
  seed: string,
): Block {
  const frequency = candidate.frequency
  if (
    typeof frequency?.chance === 'number' &&
    seededUnit(`${seed}:chance:${candidate.id}`) > frequency.chance
  ) {
    return { reason: 'not_drawn', detail: 'Not picked on this page load.' }
  }

  const impressions = state?.impressions ?? 0
  if (
    typeof frequency?.maxImpressionsPerUser === 'number' &&
    impressions >= frequency.maxImpressionsPerUser
  ) {
    return {
      reason: 'frequency_exhausted',
      detail: `Seen ${impressions} of ${frequency.maxImpressionsPerUser} allowed.`,
    }
  }

  const lastSeen = asTime(state?.lastSeenAt)
  if (
    typeof frequency?.minHoursBetweenImpressions === 'number' &&
    lastSeen !== null &&
    now - lastSeen < frequency.minHoursBetweenImpressions * HOUR_MS
  ) {
    return {
      reason: 'frequency_exhausted',
      detail: `Shown within the last ${frequency.minHoursBetweenImpressions} hours.`,
    }
  }

  const totalImpressions = candidate.stats?.impressions ?? 0
  if (
    typeof frequency?.maxImpressionsTotal === 'number' &&
    totalImpressions >= frequency.maxImpressionsTotal
  ) {
    return {
      reason: 'frequency_exhausted',
      detail: `Reached its overall cap of ${frequency.maxImpressionsTotal}.`,
    }
  }

  return null
}

const accountReason = (
  candidate: Candidate,
  state: AccountState | undefined,
  input: SelectionInput,
): Block =>
  closedReason(candidate, state, input.now.getTime()) ??
  (isShowing(candidate, input)
    ? null
    : frequencyReason(candidate, state, input.now.getTime(), input.seed))

/** A record on screen now is not closed, so it needs no answer. */
function unknownStateReason(candidate: Candidate, input: SelectionInput): Block {
  const unknown =
    (!input.states && dependsOnState(candidate)) ||
    input.maybeClosed?.includes(String(candidate.id))
  return unknown && !isShowing(candidate, input)
    ? {
        reason: 'state_unknown',
        detail: 'Could not read whether this account closed or saw it.',
      }
    : null
}

export function selectNotifications(input: SelectionInput): SelectionResult {
  const now = input.now.getTime()
  const stateById = new Map(
    (input.states || []).map((s) => [String(s.notificationId), s]),
  )
  const filtered: FilteredNotification[] = []
  const uncertain: string[] = []

  interface Eligible {
    candidate: Candidate
    variant: FilledVariant
    sortKey: number
  }
  const eligible: Eligible[] = []

  for (const candidate of input.candidates || []) {
    const state = stateById.get(String(candidate.id))

    // Audience is evaluated even for records already blocked, so a
    // preview always has a trace to annotate. It is arithmetic over an
    // already-loaded context, so this costs nothing worth saving.
    const context: EvaluationContext = {
      ...input.baseContext,
      ...(input.states
        ? stateContext(candidate, state, now)
        : UNKNOWN_STATE),
    }
    const audience = evaluateCondition(candidate.audience, context)
    const leaveOut = (block: Block) => {
      filtered.push({
        id: candidate.id,
        key: candidate.key,
        ...block,
        trace: audience.trace,
      })
      if (couldShow(candidate, state, audience.trace, context, input)) {
        uncertain.push(candidate.id)
      }
    }

    // Schedule is reported ahead of audience: it applies to everyone, so it is
    // the more fundamental answer to "why is nobody seeing this".
    const scheduleBlock = scheduleReason(candidate, now)
    if (scheduleBlock) {
      leaveOut(scheduleBlock)
      continue
    }

    if (!audience.passed) {
      leaveOut({
        reason: 'audience_failed',
        detail:
          audience.result === 'unknown'
            ? 'Some conditions could not be judged for this account.'
            : undefined,
      })
      continue
    }

    if (!isInShare(candidate, input)) {
      leaveOut({
        reason: 'audience_failed',
        detail: `Not in the share of ${candidate.audiencePercent} percent.`,
      })
      continue
    }

    const block =
      accountReason(candidate, state, input) ??
      unknownStateReason(candidate, input)
    if (block) {
      leaveOut(block)
      continue
    }

    const allowed = (candidate.variants || []).filter(
      (each) => each && evaluateWhen(each.when, context),
    )
    const usable = allowed
      .map((each) => fillVariant(each, input))
      .filter((each) => each !== null)
    const variant = pickVariant(
      candidate,
      usable,
      rotationSeed(candidate, input),
    )
    if (!variant) {
      leaveOut(
        allowed.length
          ? {
              reason: 'missing_value',
              detail: 'A value in the text is missing for this account.',
            }
          : { reason: 'disabled', detail: 'No content to show.' },
      )
      continue
    }

    eligible.push({
      candidate,
      variant,
      sortKey: weightedKey(
        input.seed,
        candidate.id,
        candidate.weight ?? 1,
      ),
    })
  }

  // System first, then priority, then the weighted shuffle, then oldest first,
  // then id so the order is total and stable.
  eligible.sort((a, b) => {
    const systemA = a.candidate.kind === 'system' ? 0 : 1
    const systemB = b.candidate.kind === 'system' ? 0 : 1
    if (systemA !== systemB) return systemA - systemB

    const priorityA = a.candidate.priority ?? 0
    const priorityB = b.candidate.priority ?? 0
    if (priorityA !== priorityB) return priorityB - priorityA

    if (a.sortKey !== b.sortKey) return b.sortKey - a.sortKey

    const createdA = asTime(a.candidate.createdAt) ?? 0
    const createdB = asTime(b.candidate.createdAt) ?? 0
    if (createdA !== createdB) return createdA - createdB

    return a.candidate.id < b.candidate.id ? -1 : 1
  })

  // An open pop-up keeps the place, whatever ranks above it now. The dashboard
  // closes it only when it is no longer in the feed.
  const isOpenModal = ({ candidate }: Eligible) =>
    candidate.placement === 'modal' && isShowing(candidate, input)
  const ordered = [
    ...eligible.filter(isOpenModal),
    ...eligible.filter((item) => !isOpenModal(item)),
  ]

  const served: ServedNotification[] = []
  const usedGroups = new Set<string>()

  for (const item of ordered) {
    const { candidate, variant } = item

    if (
      candidate.placement === 'modal' &&
      input.settings.maxModalsPerLoad === 0
    ) {
      filtered.push({
        id: candidate.id,
        key: candidate.key,
        reason: 'capped',
        detail: 'Pop-ups are off.',
      })
      continue
    }

    const group = candidate.group || undefined
    if (group && usedGroups.has(group)) {
      filtered.push({
        id: candidate.id,
        key: candidate.key,
        reason: 'group_collapsed',
        detail: `Another notification in "${group}" ranked higher.`,
      })
      continue
    }

    if (served.length >= MAX_SERVED) {
      filtered.push({
        id: candidate.id,
        key: candidate.key,
        reason: 'capped',
        detail: `Over the limit of ${MAX_SERVED} in one feed.`,
      })
      continue
    }

    // One that shows on some pages only must not hide the rest of its group on
    // the others.
    if (group && !candidate.pages?.length) usedGroups.add(group)

    const embed = embedUrl(candidate, input.values)
    served.push({
      id: candidate.id,
      key: candidate.key,
      kind: candidate.kind,
      placement: candidate.placement,
      tone: candidate.tone,
      renderer: candidate.renderer || 'standard',
      rank: served.length + 1,
      variantId: variant.id,
      title: variant.title,
      body: variant.body,
      actions: variant.actions,
      // Opt in, not opt out: a record is dismissible only if it says so. The
      // operational alerts leave this off, which is why a past-due warning
      // cannot be cleared away.
      dismissible: hasCloseButton(candidate),
      dismissAfterSeconds: candidate.dismiss?.requireSeconds,
      values: Object.keys(variant.values).length ? variant.values : undefined,
      icon: candidate.icon,
      size: candidate.size,
      sticky: candidate.sticky,
      embedUrl: embed,
      imageUrl: imageUrl(candidate),
      pages: candidate.pages?.length ? candidate.pages : undefined,
      showAfterSeconds: candidate.showAfterSeconds,
      skipsLimit:
        (candidate.placement === 'tile' &&
          candidate.kind === 'system' &&
          Boolean(input.settings.systemBypassesCap)) ||
        undefined,
      group,
      volatile:
        variant.volatile ||
        (embed !== undefined && usesVolatileValue(candidate.embedUrl)) ||
        undefined,
    })
  }

  return { served, filtered, uncertain }
}
