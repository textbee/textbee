import { randomUUID } from 'crypto'
import { pushIsOff } from '../common/push-switch'
import {
  DeliveryDevice,
  RECOVERY_MIN_VERSION_CODE,
  deliveryMode,
  deviceIsPullCapable,
  deviceVersionCode,
} from './delivery-mode'
import { deviceConfigFor } from './device-config'
import { PARKED, UNPARK_RUN, UNSENT } from './bulk-jobs/bulk-sms-state'

export { deviceIsPullCapable, deviceVersionCode }

// Who may hand a message to the phone, and when. A queue run takes its rows
// before it pushes, so a run that repeats pushes nothing. A row whose push was
// rejected stays open for the phone to claim.


// A push to a claiming build expires before a claim may take the row
export const PULL_PUSH_TTL_MS = 30 * 60 * 1000
// The push service may accept a push a few minutes after the run took the row
export const PUSH_LEASE_MS = 40 * 60 * 1000
export const MIN_CLAIM_LEASE_MS = 30 * 60 * 1000
export const CLAIM_LEASE_MARGIN_MS = 10 * 60 * 1000

// A device silent for longer is treated as one that cannot claim
export const FRESH_HEARTBEAT_MS = 24 * 60 * 60 * 1000

// handedTo value for a push to a phone that reported no install id
export const HANDED_BY_PUSH = 'fcm'

function envOn(key: string): boolean {
  const raw = process.env[key]?.trim().toLowerCase()
  return raw === 'true' || raw === '1'
}

export function pushOwnershipEnabled(): boolean {
  return envOn('RECOVERABLE_PUSH_FAILURES_ENABLED')
}

export function finalFailureEnabled(): boolean {
  return envOn('SMS_FINAL_FAILURE_ENABLED')
}

export function newRunToken(): string {
  return randomUUID()
}

type OwnershipDevice = DeliveryDevice & {
  lastHeartbeat?: Date
  pushInstallId?: string
}

function heartbeatIsFresh(device: OwnershipDevice | null | undefined, now: Date): boolean {
  const last = device?.lastHeartbeat ? new Date(device.lastHeartbeat).getTime() : NaN
  return Number.isFinite(last) && now.getTime() - last < FRESH_HEARTBEAT_MS
}

// The device can come and get a message whose push did not arrive
export function deviceCanClaim(
  device: OwnershipDevice | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!device || !heartbeatIsFresh(device, now)) return false
  const versionCode = deviceVersionCode(device)
  const config = deviceConfigFor(device as any)
  // Each build asks through the endpoint it knows
  return (
    (versionCode >= RECOVERY_MIN_VERSION_CODE && config.recoveryPollEnabled) ||
    (deviceIsPullCapable(device) && config.pullEnabled)
  )
}

// The install that holds the push token claims through the new endpoint, so
// its pushes get a short life. pushInstallId is set only by such an install.
export function deviceUsesPull(
  device: OwnershipDevice | null | undefined,
  now: Date = new Date(),
): boolean {
  return (
    !!device &&
    !!device.pushInstallId &&
    deviceIsPullCapable(device) &&
    heartbeatIsFresh(device, now) &&
    deviceConfigFor(device as any).pullEnabled
  )
}

// metadata.transport of a message that waits for a claim, or that a claim took
export const PULL_TRANSPORT = 'pull'

// The device mark goes before the rows, and is kept this long after it, so a
// check that finds no rows cannot clear it while a run still writes them
export const LEFT_MARK_GRACE_MS = 10 * 60 * 1000

// In poll mode only the install that connected the device gets its messages.
// While none is known, the first one that asks does.
export function ownsClaims(
  device: { ownerInstallId?: string | null; pushInstallId?: string | null } | null | undefined,
  installId: string,
): boolean {
  const owners = [device?.ownerInstallId, device?.pushInstallId].filter(Boolean)
  return owners.length === 0 || owners.includes(installId)
}

// Leaves messages for a device in poll mode to its next claim, with no push.
// Only rows no push and no claim has, and each row once, so a run that
// repeats changes nothing. The build is written again: a row queued before an
// app update was never handed out, so the new build can take it. The due time
// starts the claim window of a message scheduled long ago.
export function leaveForClaim(
  smsIds: unknown[],
  device: OwnershipDevice,
  now: Date,
): {
  mark: Record<string, any>
  filter: Record<string, any>
  update: Record<string, any>
} {
  return {
    // For the device; written before the rows
    mark: { $set: { messagesLeftAt: now } },
    filter: {
      _id: { $in: smsIds },
      ...UNSENT,
      'metadata.claimableAt': { $exists: false },
    },
    update: {
      $set: {
        // Also for a row the status sweep gave up on before its turn came
        status: 'pending',
        'metadata.claimableAt': now,
        'metadata.transport': PULL_TRANSPORT,
        'metadata.appVersionCode': deviceVersionCode(device),
        dispatchDueAt: now,
      },
      $unset: { [PARKED]: 1, [UNPARK_RUN]: 1, errorMessage: 1 },
    },
  }
}

// Nothing can bring a message to this device: no push reaches it, and its app
// does not ask in any way
export function deviceIsUnreachable(
  device: OwnershipDevice | null | undefined,
  now: Date = new Date(),
): boolean {
  return (
    !!device &&
    deliveryMode(device) === 'none' &&
    // Without push ownership a rejected push is not kept for the app to ask for,
    // and a server without push has no rejected push to keep
    (pushIsOff() || !(pushOwnershipEnabled() && deviceCanClaim(device, now)))
  )
}

// Push errors that prove the push service did not accept the message. Server
// errors, timeouts and connection errors prove nothing: the push may have landed.
// Rate and auth errors are left out too: the push library repeats a request
// whose reply was lost, and the repeat can get one of those for a message the
// first request delivered.
const REJECTED_PUSH_CODES = new Set([
  'messaging/invalid-argument',
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered',
  'messaging/mismatched-credential',
  'messaging/invalid-payload',
  'messaging/payload-size-limit-exceeded',
  'messaging/invalid-recipient',
  'app/invalid-credential',
])

export function pushWasRejected(error: { code?: unknown } | null | undefined): boolean {
  const code = typeof error?.code === 'string' ? error.code.toLowerCase() : ''
  return REJECTED_PUSH_CODES.has(code)
}

export function claimLeaseMs(limit: number, sendDelaySeconds: number): number {
  const sendTimeMs = Math.max(0, limit) * Math.max(0, sendDelaySeconds) * 1000
  return Math.max(MIN_CLAIM_LEASE_MS, sendTimeMs + CLAIM_LEASE_MARGIN_MS)
}

// How long the app waits before its next claim. Raise it to slow the fleet down.
export function claimRetryAfterSeconds(): number {
  const parsed = Number.parseInt(process.env.CLAIM_RETRY_AFTER_SECONDS ?? '', 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

// Not cut like an install id: two long ids must not become one
export function cleanClaimId(value: unknown): string | undefined {
  const id = typeof value === 'string' ? value.trim() : ''
  return id && id.length <= 64 ? id : undefined
}

export function cleanInstallId(value: unknown): string {
  return typeof value === 'string' ? value.trim().slice(0, 64) : ''
}
