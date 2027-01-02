// Shared response types for the backend API. Kept permissive (most fields
// optional) to match the loosely-typed backend payloads and the project's
// non-strict TS config, while still giving components real autocomplete.

export interface User {
  _id?: string
  id?: string
  name?: string
  email?: string
  phone?: string
  role?: string
  avatar?: string | null
  emailVerifiedAt?: string | null
  // Missing on an older API and for a verified email.
  emailVerificationWaived?: boolean
  onboardingCompletedAt?: string | null
  // Set when the user asks for deletion, which starts a 30-day window. Real
  // field on the user schema, and read by the account-deletion banner, but it
  // was missing from this type.
  accountDeletionRequestedAt?: string | null
  createdAt?: string
  // Drives the onboarding checklist. Structurally compatible with the
  // UserShape that get-started/steps.ts takes, so useCurrentUser can feed it.
  onboarding?: {
    completedAt?: string | null
    currentStepId?: string
    skippedStepIds?: string[]
  }
  // Absent keys mean on
  notificationPreferences?: NotificationPreferences
  // productEmails false: the account used the unsubscribe link in an email
  emailPreferences?: { productEmails?: boolean }
}

export interface NotificationPreferences {
  deviceOfflineEmail?: boolean
}

// productEmails is the setting the unsubscribe link in emails changes
export type NotificationPreferencesUpdate = NotificationPreferences & {
  productEmails?: boolean
}

export interface GatewayStats {
  totalSentSMSCount?: number
  totalReceivedSMSCount?: number
  totalDeviceCount?: number
  totalApiKeyCount?: number
}

export interface SmsPermissionStatus {
  needsSmsPermission: boolean | null
  hoursSinceFailure: number | null
  deviceId: string | null
  deviceName: string | null
  failedAt: string | null
  // failure: the latest send failed. heartbeat: the phone reports it off.
  source: 'failure' | 'heartbeat' | null
}

export interface Device {
  _id: string
  brand?: string
  model?: string
  // Custom name the user set in the dashboard.
  name?: string | null
  enabled?: boolean
  // The device the API sends from when a request omits deviceId.
  isDefault?: boolean
  // No `status` field: the Device schema has none and the API never sends one,
  // so `device.status === 'online'` was always false and every device rendered
  // with the muted "inactive" badge even while enabled and working.
  // Online state is derived from the heartbeat fields below.
  lastHeartbeat?: string | null
  heartbeatEnabled?: boolean
  heartbeatIntervalMinutes?: number
  appVersionCode?: number
  appVersionName?: string | null
  // From the latest status update; newer than the registration fields above.
  appVersionInfo?: {
    versionCode?: number | null
    versionName?: string | null
  } | null
  appStateInfo?: {
    hasSendSmsPermission?: boolean
    hasReadPhoneStatePermission?: boolean
    stickyNotificationEnabled?: boolean
    lastUpdated?: string
  }
  // push: textbee pushes messages to it. poll: no push, it asks for them.
  // none: neither, so sends to it fail. Absent from an older API.
  deliveryMode?: 'push' | 'poll' | 'none'
  // Latest app build for this device, sent only with deliveryMode poll
  latestAppVersionCode?: number
  // Seconds between two checks for messages, sent only with deliveryMode poll
  pollIntervalSeconds?: number
  // Minutes between two checks without the always-on service, with it
  periodicJobMinutes?: number
  // The app on the device and where it came from. Absent from an older API.
  appPackage?: string
  installSource?: 'play_store' | 'apk' | 'other_store' | 'unknown'
  // As of the last heartbeat, so up to one interval old
  batteryInfo?: {
    percentage?: number
    isCharging?: boolean
    lastUpdated?: string
  } | null
  networkInfo?: { networkType?: string } | null
  // Absent from older app builds
  powerInfo?: { isIgnoringBatteryOptimizations?: boolean } | null
  sentSMSCount?: number
  receivedSMSCount?: number
  receiveSMSEnabled?: boolean
  // The phone's last SIM report, replaced whole on every heartbeat.
  simInfo?: {
    lastUpdated?: string
    sims?: DeviceSim[]
  } | null
  // Phone numbers the user typed per slot. A label only.
  simNumbers?: SimNumber[] | null
  // The API key the app on this phone last used is revoked.
  apiKeyRevoked?: boolean
  // 'device-link' when that key was made by phone sign-in
  apiKeySource?: string
  // When the dashboard's Disconnect device turned it off; only while it is off for that reason
  disconnectedAt?: string | null
  // The owner's offline alerts switch; absent means on
  offlineAlertsEnabled?: boolean
  // The owner's minutes of silence before an alert; absent means the default
  offlineAlertAfterMinutes?: number
  // The default of the server. Absent from an API without the setting above
  offlineAlertDefaultMinutes?: number
  // Which app the device runs; only while the server knows a newer app
  appKind?: 'new' | 'old'
  // It runs the old app without working push, so it moves with the new app's APK
  moveNeedsApk?: boolean
  // The old app still runs on the phone after the device moved to the new app
  oldAppRunning?: boolean
  // The old app runs, but the new app has gone quiet
  newAppNotRunning?: boolean
  // Enabled devices that seem to run the other app on the same phone
  samePhoneAs?: string[]
  createdAt?: string
}

export interface DeviceSim {
  subscriptionId?: number
  // Zero-based: 0 is SIM 1
  simSlotIndex?: number
  carrierName?: string
  displayName?: string
}

export interface SimNumber {
  slotIndex: number
  phoneNumber: string
}

// A device whose app last used the key and reported in the last 7 days.
export interface ApiKeyDevice {
  _id: string
  name?: string | null
  brand?: string
  model?: string
  lastHeartbeat: string
}

export interface ApiKey {
  _id: string
  apiKey: string
  // Last 4 characters; missing on an older key not used since the field was added
  keyTail?: string
  name?: string
  status?: 'active' | 'revoked'
  lastUsedAt?: string | null
  createdAt?: string
  revokedAt?: string
  usageCount?: number
  // Active keys only.
  devices?: ApiKeyDevice[]
  // 'device-link' for a key made by phone sign-in; missing for a hand-made key
  source?: string
  // The phone a sign-in key works for; null when that device was deleted
  linkedDevice?: LinkedDevice | null
  // The AI app an app connection key was made for; null when its request is gone
  app?: ConnectedApp | null
  // 'sheets' for textbee for Google Sheets, which has no access to webhooks
  appScope?: string
}

export type AppConnectionKind = 'known' | 'web' | 'local' | 'app'

// The app of an app connection key, as GET /auth/api-keys shows it
export interface ConnectedApp {
  name: string
  // True only when textbee knows who the app is
  confirmed: boolean
  kind: AppConnectionKind | string
  // The host or address scheme the app returns to
  returnHost: string
  // textbee's app for Zapier: the webhooks it added end with its last key
  isZapier?: boolean
}

export interface LinkedDevice {
  _id: string
  name?: string | null
  brand?: string | null
  model?: string | null
  lastHeartbeat?: string | null
  enabled?: boolean
}

export const SIGN_IN_KEY_SOURCE = 'device-link'
export const APP_CONNECTION_KEY_SOURCE = 'app-connection'

export interface Plan {
  name?: string
  dailyLimit?: number
  monthlyLimit?: number
  bulkSendLimit?: number
  deviceLimit?: number
  // Absent means the server default applies. -1 means unlimited.
  webhookLimit?: number
  // Absent or -1: no plan limit (the API still caps an account at 1,000).
  templateLimit?: number
  // Prices are in cents and live on the plan as monthlyPrice/yearlyPrice.
  // This type previously declared amount/currency/recurringInterval, which the
  // plans endpoint has never sent: those belong to Subscription, populated
  // from the payment provider. Anything reading plan.amount silently saw
  // undefined and rendered a paid plan as free.
  monthlyPrice?: number
  yearlyPrice?: number
  isActive?: boolean
  // Live checkout promotion for this plan. Absent or null when none applies.
  promotion?: PlanPromotion | null
}

/** A promotion from /billing/plans. Prices are in cents. */
export interface PlanPromotion {
  label: string
  percentOff: number
  endsAt: string | null
  duration: 'once' | 'repeating' | 'forever'
  durationInMonths: number | null
  monthlyPrice: number | null
  yearlyPrice: number | null
  newCheckoutsOnly: boolean
}

export interface SubscriptionUsage {
  dailyLimit?: number
  monthlyLimit?: number
  bulkSendLimit?: number
  deviceLimit?: number
  webhookLimit?: number
  templateLimit?: number
  processedSmsToday?: number
  // Counts the current billing period; the name predates periods.
  processedSmsLastMonth?: number
  monthlyPeriodStart?: string
  monthlyResetAt?: string
  dailyRemaining?: number
  monthlyRemaining?: number
  dailyUsagePercentage?: number
  monthlyUsagePercentage?: number
  /** Message limits are reduced until an unpaid renewal goes through. */
  paymentHold?: boolean
}

export type SubscriptionStatus = 'active' | 'past_due' | 'canceled' | string

export interface Subscription {
  plan?: Plan
  usage?: SubscriptionUsage
  status?: SubscriptionStatus
  polarSubscriptionId?: string
  /** Set when the plan was assigned by hand, outside Polar. */
  assignedManually?: boolean
  amount?: number
  currency?: string
  recurringInterval?: string
  subscriptionStartDate?: string
  currentPeriodEnd?: string
  cancelAtPeriodEnd?: boolean
  discountId?: string | null
  customDailyLimit?: number | null
  customMonthlyLimit?: number | null
  customBulkSendLimit?: number | null
  customDeviceLimit?: number | null
}

export type ApiKeyStatusFilter = 'active' | 'revoked' | 'all'

/**
 * One webhook delivery attempt, as the notifications endpoint returns it.
 *
 * Previously typed as `unknown[]` on the envelope, which meant the deliveries
 * table received `unknown[]` and its own row type went unchecked.
 */
export interface WebhookNotification {
  _id?: string
  event?: string
  webhookEvent?: string
  deliveryUrl?: string
  webhookSubscription?: { deliveryUrl: string }
  createdAt?: string
  status: string
  computedStatus?: string
  deviceData?: { brand?: string; model?: string; name?: string | null }
  smsData?: { _id?: string }
  payload?: unknown
}

// A saved message text. {{ name }} variables fill in at send time.
export interface MessageTemplate {
  id: string
  name: string
  body: string
  variables: string[]
  lastUsedAt: string | null
  useCount: number
  createdAt: string
  updatedAt: string
}

/** One page of GET /gateway/templates. */
export interface MessageTemplatePage {
  data: MessageTemplate[]
  meta: { page: number; limit: number; total: number; totalPages: number }
}

export interface WebhookSubscription {
  _id: string
  name?: string
  deliveryUrl?: string
  events?: string[]
  deviceIds?: string[]
  isActive?: boolean
  createdAt?: string
  // Added by textbee's app for Zapier, at an address someone else set since
  zapierAddressChanged?: boolean
}

// ---------- dashboard notifications ----------

export type NotificationTone =
  | 'info'
  | 'success'
  | 'warning'
  | 'critical'
  | 'promo'

// Every field the server can leave out is optional, and an unknown type is never
// shown. See lib/notices/actions.ts.
export interface NotificationAction {
  label: string
  /** Absent means link. */
  type?: string
  href?: string
  style?: string
  target?: string
  trackAs?: string
  icon?: string
  /** For checkout. */
  plan?: string
  interval?: string
  /** For snooze. Only to show: the server uses its own value. */
  hours?: number
  /** Absent means true in a pop-up and false in a bar. */
  closeOnClick?: boolean
}

export interface ServedNotification {
  id: string
  key: string
  kind: 'system' | 'campaign'
  placement: 'tile' | 'modal'
  tone: NotificationTone
  renderer: string
  rank: number
  variantId: string
  title: string
  body?: string
  /** ISO dates for the {{name}} tokens in title, body and labels. */
  values?: Record<string, string>
  icon?: string
  /** Absent means compact. */
  size?: 'regular' | 'compact'
  sticky?: boolean
  /** A Google Form to show in a pop-up. */
  embedUrl?: string
  imageUrl?: string
  /** Dashboard paths that show it. Absent means every page. */
  pages?: string[]
  showAfterSeconds?: number
  /** Shows also when the limit of bars is reached. */
  skipsLimit?: boolean
  /** One page shows only the first notification of a group. */
  group?: string
  /** Holds a value that gets old fast, so it never shows from the stored copy. */
  volatile?: boolean
  /** The position of an action is its actionIndex in a dismissal. */
  actions: NotificationAction[]
  dismissible: boolean
  dismissAfterSeconds?: number
}

export interface NotificationFeed {
  // False means this account should render the dashboard's own built-in
  // messages instead. The engine is then off for it and the list is empty.
  engineEnabled: boolean
  settings: { maxTilesAtOnce: number; maxModalsPerLoad: number } | null
  notifications: ServedNotification[]
  /**
   * Browser storage keys of the built-in messages, each paired with the
   * notification that replaces it. Sent only while the engine is on.
   */
  dismissalMigrations?: Array<{ storageKey: string; notificationId: string }>
  /** Ids the server could not judge, because a lookup failed. */
  uncertain?: string[]
  /**
   * Set by the dashboard while notices are missing only for that reason and no
   * answer was complete yet: the count of such answers in a row.
   */
  unsure?: number
  /** Set by the dashboard on its stored copy: when the server sent it. */
  copiedAt?: number
}

export type NotificationEventType = 'impression' | 'click' | 'dismiss'

export interface NotificationEvent {
  notificationId: string
  type: NotificationEventType
  variantId?: string
}

// Phone sign-in: the link page's view of one request. The server builds the
// choices and every text; the page only shows them.
export interface DeviceLinkWarning {
  code: string
  text: string
}

export interface DeviceLinkDeviceOption {
  type: 'reconnect'
  deviceId: string
  name: string | null
  brand: string | null
  model: string | null
  lastSeenAt: string | null
  enabled: boolean
  match?: string
  warning: DeviceLinkWarning | null
  allowed: boolean
  group: 'main' | 'replace'
  // The "Turn this device on" box, for a device that is off. Null or missing:
  // no box. allowed is false when turning it on would pass the plan's limit.
  // disconnectedAt: when the account turned it off outside the app.
  turnOn?: { default: boolean; allowed: boolean; disconnectedAt?: string | null } | null
}

export interface DeviceLinkNewOption {
  type: 'new'
  allowed: boolean
  warning: DeviceLinkWarning | null
  group: 'main'
}

export type DeviceLinkOption = DeviceLinkDeviceOption | DeviceLinkNewOption

export interface DeviceLinkActiveDevice {
  deviceId: string
  name: string | null
  brand: string | null
  model: string | null
  lastSeenAt: string | null
  isDefault: boolean
  // A webhook is limited to this device, so it gets nothing from a new one
  hasOwnWebhook: boolean
}

export interface DeviceLinkLookup {
  mode: 'choose' | 'reconnect-only' | 'blocked'
  status: 'pending' | 'approved' | 'denied'
  phone: { name?: string | null; brand?: string | null; model?: string | null }
  requestedFrom?: string
  browserFrom?: string
  sameNetwork?: boolean
  strongSameNetwork?: boolean
  mustTypeCode: boolean
  accountEmail?: string
  emailVerified?: boolean
  expiresAt: string
  // Seconds left on the server's clock, when the server sends them
  secondsLeft?: number
  // null or missing: no default choice. Otherwise the page offers to make a
  // new phone the account's default device.
  defaultChoice?: { currentDefaultName: string | null } | null
  defaultName?: string
  // limit is null on a plan without a device limit
  deviceLimit?: {
    limit: number | null
    active: number
    reached: boolean
    // The next plan with room for more devices, when the page may offer it;
    // its deviceLimit is null for no limit
    upgrade?: { plan: string; name: string; deviceLimit: number | null } | null
  }
  // The devices the approval can turn off to make room; sent at the limit only
  activeDevices?: DeviceLinkActiveDevice[]
  // A Device ID, 'new', or null
  suggested: string | null
  message: string | null
  options: DeviceLinkOption[]
}

// Whether the dashboard offers the code field, and which tab opens first
export interface DeviceLinkSettings {
  enabled: boolean
  defaultTab?: string
}

/** One row of GET /gateway/conversations: a contact and its newest message. */
export interface Conversation {
  // E.164 number, short code digits, or a lowercase sender name
  contact: string
  lastMessage: {
    id: string
    message?: string
    direction: 'sent' | 'received'
    status: string
    createdAt: string
    deviceId: string
  }
  unread: boolean
}

export interface ConversationPage {
  data: Conversation[]
  nextCursor: string | null
  hasMore: boolean
}
