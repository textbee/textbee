import {
  forwardRef,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Optional,
} from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import {
  DISCONNECT_RECORD_UNSET,
  Device,
  DeviceDocument,
  TURNED_OFF_BY,
  turnedOffByAccount,
} from './schemas/device.schema'
import { Model, Types } from 'mongoose'
import * as firebaseAdmin from 'firebase-admin'
import { DeviceTombstone, DeviceTombstoneDocument } from './schemas/device-tombstone.schema'
import {
  ReceivedSMSDTO,
  RegisterDeviceInputDTO,
  SendBulkSMSInputDTO,
  SendSMSInputDTO,
  SMSData,
  UpdateDeviceInputDTO,
  UpdateSMSStatusDTO,
  ClaimMessagesInputDTO,
  HeartbeatInputDTO,
  HeartbeatResponseDTO,
} from './gateway.dto'
import { User } from '../users/schemas/user.schema'
import { AuthService } from '../auth/auth.service'
import { DEVICE_LINK_KEY_SOURCE, SERVER_MADE_KEY_SOURCES } from '../auth/schemas/api-key.schema'
import { SMS } from './schemas/sms.schema'
import { ConversationsService } from './conversations.service'
import {
  contactQueryValues,
  deviceCountries,
  simCountryIso,
  toContactNumber,
} from './contact-number'
import { SMSType } from './sms-type.enum'
import { SMSBatch } from './schemas/sms-batch.schema'
import { SMSPartReport } from './schemas/sms-part-report.schema'
import { BatchResponse, Message } from 'firebase-admin/messaging'
import { WebhookEvent } from '../webhook/webhook-event.enum'
import { WebhookService } from '../webhook/webhook.service'
import { BillingService } from '../billing/billing.service'
import { UsersService } from '../users/users.service'
import { UserRollupService } from '../users/user-rollup.service'
import { SmsQueueService, jobsKeptAfter } from './queue/sms-queue.service'
import { PartiallySentError } from './partially-sent.error'
import { escapeRegExp } from '../common/escape-regexp'
import { normalizeOsFields } from './os-version'
import { InstallSource, installFacts, installSourceFor, updatedByStore } from './install-source'
import { assertValidRecipients } from './recipients'
import { encodeCursor } from './cursor'
import {
  isMalformedReceivedSms,
  isTooLateForWebhook,
  lateArrivalTimestamps,
  receivedSmsIgnoreReason,
  resolveReceivedAt,
} from './received-sms-input'
import { appVersionMetadata } from './app-version-metadata'
import {
  APP_VERSION_HISTORY_PROJECTION,
  AppVersionHistoryChange,
  appVersionHistoryChange,
  cleanAppInstallReport,
} from './app-version-history'
import { SIM_ON_BULK_REQUEST_ERROR, parseSim } from './sim'
import { SimPayload, resolveSimRequest } from './sim-request'
import { assertMessageFits } from './message-size'
import { mergeSimNumbers } from './sim-numbers'
import {
  RECOVERY_MIN_VERSION_CODE,
  cleanClosedNoticeIds,
  deviceConfigFor,
} from './device-config'
import {
  deliveryMode,
  deviceMayPoll,
  heartbeatDropsToken,
  holdsToken,
  pushInfoReport,
  pushUnavailableSince,
  registrationDropsToken,
  reportsNoPush,
} from './delivery-mode'
import { pushIsOff } from '../common/push-switch'
import {
  HANDED_BY_PUSH,
  PULL_TRANSPORT,
  deviceIsPullCapable,
  deviceIsUnreachable,
  LEFT_MARK_GRACE_MS,
  leaveForClaim,
  ownsClaims,
  claimLeaseMs,
  claimRetryAfterSeconds,
  cleanClaimId,
  cleanInstallId,
  deviceVersionCode,
} from './push-ownership'
import {
  CLAIM_COOLDOWN_MS,
  CLAIM_LIMIT,
  MAX_DISPATCH_ATTEMPTS,
  POLL_COOLDOWN_MS,
  installClaimFilters,
  leftForClaimFilter,
  pendingRecoveryFilter,
  repeatedClaimFilter,
  toRecoveryPayload,
} from './pending-recovery'
import {
  DISPATCH_FAILED_ERROR_CODE,
  ErrorHistoryEntry,
  PUSH_UNAVAILABLE_ERROR_CODE,
  PUSH_UNAVAILABLE_MESSAGE,
  SEND_INTERRUPTED_ERROR_CODE,
  SEND_INTERRUPTED_MESSAGE,
  errorHistoryAppend,
  errorHistoryAppendStage,
  errorHistoryEntry,
  literalSetStage,
} from './error-history'
import {
  StatusReport,
  decideStatusReport,
  isReportedStatus,
  statusReportEntry,
} from './status-report-decision'
import {
  hasNestedSimUsed,
  resolveSimSelection,
  resolveSimUsedReport,
} from './sim-report'
import {
  loadSmsPermissionStatus,
  reportsSmsPermissionOff,
} from './sms-permission-status'
import {
  resolveReportAttempt,
  resolveReportedAt,
} from './status-report-input'
import { toDirection, toStoredType } from './message-direction'
import { ParsedMessageQuery } from './message-query'
import { pushData, smsAndroidConfig } from './fcm-push-options'
import {
  FCM_SEND_SKIPPED_ERROR_CODE,
  shouldSkipFcmSend,
  skippedBatchResponse,
} from './fcm-send-skip'
import {
  DispatchPlan,
  isDispatchPacingEnabled,
  releaseDispatchUpdate,
  reserveDispatchUpdate,
  resolvePacingDelay,
  resolveSendDelaySeconds,
} from './queue/dispatch-pacing'
import { Job } from 'bull'
import { SmsBatchStatusService } from './sms-batch-status.service'
import { findSmsError, presentSms } from './sms-errors'
import { carrierVerdict, carrierVerdictEnabled } from './carrier-verdict'
import {
  PartReportInput,
  multipartFailureFinalEnabled,
  partReportKey,
  partReportsStoreEnabled,
  resolvePartReport,
} from './part-report'
import { presentSmsBatch } from './sms-batch-response'
import { insertSkippingDuplicates } from './bulk-jobs/insert-new'
import { PARKED, UNSENT, WAVE_RUN, parkLeftUpdate } from './bulk-jobs/bulk-sms-state'
import { BulkJob } from './bulk-jobs/schemas/bulk-job.schema'

export type BulkJobQueueInput = {
  device: any
  smsBatchId: Types.ObjectId
  bulkJobId: string
  sim: {
    stored: Record<string, any>
    payload: SimPayload
    metadata: Record<string, any>
  }
  scheduledAt?: Date
  // Pacing time of the job's messages queued before these, for a schedule
  scheduledOffsetMs?: number
  messages: Array<{
    smsId: Types.ObjectId
    recipient: string
    contactNumber?: string
    message: string
    // Stores the message cancelled with this reason: never queued or billed
    cancelReason?: string
  }>
}
import { BatchRequestDetails } from './batch-request'
import { apiKeyUsageUpdate } from './api-key-usage'
import { LinkHeaders, storedPhoneId } from '../device-links/device-link-input'
import {
  DeviceLink,
  DeviceLinkDocument,
} from '../device-links/schemas/device-link.schema'
import { makeDefaultDevice } from './default-device'
import { DeviceAlertsService } from '../device-alerts/device-alerts.service'
import { moveStatuses } from './device-move'
import {
  isOwnOfflineAfter,
  OWN_OFFLINE_AFTER_MINUTES,
} from '../device-alerts/rules/watch-rules'
import {
  REPLACED_INSTALL_PROJECTION,
  callerInstallId,
  dropsReceivedSms,
  fromReplacedInstall,
  movedConfig,
  refusedConfig,
} from './replaced-install'

// Tries before a report that keeps losing races keeps only its history entry
const STATUS_REPORT_TRIES = 3

// A null projection defeats mongoose's projection inference without strictNullChecks
type LeanSMS = SMS & { _id: Types.ObjectId }

const STATUS_EVENTS: Record<string, WebhookEvent> = {
  sent: WebhookEvent.MESSAGE_SENT,
  delivered: WebhookEvent.MESSAGE_DELIVERED,
  failed: WebhookEvent.MESSAGE_FAILED,
}

// Filter that misses when the trail already holds this report's failure,
// so a report retried while the first copy is in flight is stored once
function notRecordedYet(entries: ErrorHistoryEntry[], report: StatusReport) {
  const entry = entries[entries.length - 1]
  if (!entry || !report.at || entry.source !== 'device') return {}
  const match = { $elemMatch: { source: 'device', code: entry.code, at: entry.at } }
  return {
    issueHistory: { $not: match },
  }
}

// Two ids that name the same record, in any letter case
function sameId(a: unknown, b: unknown): boolean {
  const left = String(a ?? '')
  const right = String(b ?? '')
  return (
    Types.ObjectId.isValid(left) &&
    Types.ObjectId.isValid(right) &&
    new Types.ObjectId(left).equals(new Types.ObjectId(right))
  )
}

// The install that sends a push address, or says that its phone has none, with
// its install id owns the device. With a push address only the header counts;
// pushInstallId holds the id of the body.
function ownerUpdate(
  input: { fcmToken?: string; pushUnavailable?: boolean; installId?: string },
  phone: LinkHeaders,
): { ownerInstallId?: string } {
  const installId =
    phone.installId || (reportsNoPush(input) ? cleanInstallId(input.installId) : '')
  return (input?.fcmToken || reportsNoPush(input)) && installId
    ? { ownerInstallId: installId }
    : {}
}

// What a call says about push on its phone, read by the service and never $set as is
const PUSH_REPORT_FIELDS = [
  'pushUnavailable',
  'playServicesStatus',
  'pushTokenError',
  'pullCapable',
] as const

// The heartbeat fields that make a call the device's push address, install or key
const PUSH_OWNER_FIELDS = [
  'fcmToken',
  'fcmTokenUpdatedAt',
  'pushInstallId',
  'ownerInstallId',
  'installId',
  'apiKey',
  'pushInfo.playServicesStatus',
  'pushInfo.tokenError',
  'pushInfo.checkedAt',
  'pushInfo.unavailableSince',
  'pullInfo.pullCapable',
  'pullInfo.lastUpdated',
]

// The heartbeat fields that say which build the device runs
const APP_VERSION_FIELDS = [
  'appPackage',
  'appVersionCode',
  'appVersionName',
  'appVersionInfo.versionCode',
  'appVersionInfo.versionName',
  'appVersionInfo.lastUpdated',
]

// Clears a push token with everything stored about it
const PUSH_TOKEN_UNSET = {
  fcmToken: 1,
  fcmTokenUpdatedAt: 1,
  fcmTokenInvalidatedAt: 1,
  fcmTokenInvalidReason: 1,
  pushInstallId: 1,
} as const

// Clears the proof that the app reported without a token
const PUSH_REPORT_UNSET = {
  'pushInfo.checkedAt': 1,
  'pushInfo.unavailableSince': 1,
} as const

// { a: 1 } as { 'prefix.a': 1 }, so the other stored values stay
function underPrefix(prefix: string, values: object = {}): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [`${prefix}.${key}`, value]),
  )
}

// What a replaced install's update may not change: the push address, the
// install, and the app version, which are now the facts of the newer install
const REPLACED_INSTALL_DROPPED_FIELDS = [
  'fcmToken',
  ...PUSH_REPORT_FIELDS,
  'installId',
  'appVersionCode',
  'appVersionName',
  'installerPackage',
  'initiatingPackage',
  'appLastUpdateTime',
] as const

// Off since the account turned it off outside the app; it gets no messages
function offByAccount(device: { enabled?: boolean; turnedOffBy?: string }): boolean {
  return device.enabled === false && turnedOffByAccount(device)
}

// Device routes that only the textbee app calls
const APP_DEVICE_ROUTES = new Set([
  'PATCH /gateway/devices/:id',
  'POST /gateway/devices/:id/heartbeat',
  'POST /gateway/devices/:id/receive-sms',
  'POST /gateway/devices/:id/receiveSMS',
  'PATCH /gateway/devices/:id/sms-status',
  'GET /gateway/devices/:id/messages/pending',
  'POST /gateway/devices/:id/messages/claim',
  'POST /gateway/devices/:id/rating-request',
  'POST /gateway/devices/:id/disconnect',
])

// device.user is a ref, so it is an ObjectId unless the query populated it.
function userIdOf(user: any) {
  return user?._id ?? user
}

// Result of adding an immediate request to the device backlog
type DispatchReservation = {
  pacingDelayMs: number
  // Busy time added to the device, given back if queueing fails
  reservedMs: number
  // Busy time per message
  delayMs: number
  busyUntil?: Date
}

const NO_RESERVATION: DispatchReservation = {
  pacingDelayMs: 0,
  reservedMs: 0,
  delayMs: 0,
}

// What a queue hand-off did, so a failed one can be undone
type QueueRun = {
  reservation: DispatchReservation
  addedJobs: Job[]
  // Jobs a failed enqueue could not roll back
  keptJobs: Job[]
}

function newQueueRun(): QueueRun {
  return { reservation: NO_RESERVATION, addedJobs: [], keptJobs: [] }
}

// Messages in jobs that count toward the device backlog
function backlogMessagesIn(jobs: Job[]): number {
  return jobs
    .filter((job) => job.data?.inDeviceBacklog)
    .reduce((count, job) => count + (job.data.fcmMessages?.length ?? 0), 0)
}

// The later of the plan's own end and the device's projected busy time, since
// a paced request finishes only after the backlog ahead of it
function estimateCompletion(planEndMs: number, reservation: DispatchReservation) {
  const busyUntilMs = reservation.busyUntil?.getTime() ?? 0
  return new Date(Math.max(planEndMs, busyUntilMs)).toISOString()
}

// Bulk job rows no wave pushed, and the job states that hold them back
// from a phone claim
const UNPUSHED = {
  'metadata.pushJob': { $exists: false },
  [WAVE_RUN]: { $exists: false },
}
const HELD_BULK_STATUSES = ['paused', 'cancelled', 'failed', 'gone']

@Injectable()
export class GatewayService {
  constructor(
    @InjectModel(Device.name) private deviceModel: Model<DeviceDocument>,
    @InjectModel(DeviceTombstone.name)
    private deviceTombstoneModel: Model<DeviceTombstoneDocument>,
    @InjectModel(SMS.name) private smsModel: Model<SMS>,
    @InjectModel(SMSBatch.name) private smsBatchModel: Model<SMSBatch>,
    @InjectModel(SMSPartReport.name)
    private smsPartReportModel: Model<SMSPartReport>,
    private authService: AuthService,
    private webhookService: WebhookService,
    private billingService: BillingService,
    private smsQueueService: SmsQueueService,
    private usersService: UsersService,
    private readonly userRollup: UserRollupService,
    private readonly batchStatus: SmsBatchStatusService,
    @InjectModel(DeviceLink.name)
    private deviceLinkModel: Model<DeviceLinkDocument>,
    // Optional so unit tests that build this service by hand need not pass it
    @Optional() private readonly conversations?: ConversationsService,
    // Optional, so a test module without it still builds the service
    @Optional()
    @Inject(forwardRef(() => DeviceAlertsService))
    private readonly deviceAlerts?: DeviceAlertsService,
    @Optional()
    @InjectModel(BulkJob.name)
    private bulkJobModel?: Model<BulkJob>,
  ) {}

  // Blocks creating or re-enabling a device when the user's plan device limit
  // is reached. Effective limit comes from the subscription override or the
  // plan (deviceLimit of -1 or missing means unlimited). Only enabled devices
  // count toward the limit. Fails open if the limit lookup itself errors.
  private async assertDeviceLimitNotReached(
    userId: Types.ObjectId | string,
    {
      excludeDeviceId,
      installSource,
    }: {
      excludeDeviceId?: Types.ObjectId | string
      installSource?: InstallSource
    } = {},
  ): Promise<void> {
    const reached = await this.deviceLimitReached(userId, excludeDeviceId)
    if (reached) {
      const { deviceLimit, activeDeviceCount } = reached
      this.billingService
        .notifyDeviceLimitReached(userId, deviceLimit, activeDeviceCount)
        .catch((error) => {
          console.error('failed to send device limit notification', error)
        })

      // The pricing address is left out for installs that cannot open it
      const upgradeHint =
        installSource === 'play_store'
          ? ''
          : ', or upgrade your plan at https://textbee.dev/pricing'
      throw new HttpException(
        {
          message: `Active device limit reached: your plan allows up to ${deviceLimit} active device(s) and you have ${activeDeviceCount}. Disable or delete another device${upgradeHint}`,
          hasReachedLimit: true,
          deviceLimit,
          activeDeviceCount,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
  }

  // The limit and the active count when one more active device would pass
  // the plan's limit; null while there is room or the lookup fails
  private async deviceLimitReached(
    userId: Types.ObjectId | string,
    excludeDeviceId?: Types.ObjectId | string,
  ): Promise<{ deviceLimit: number; activeDeviceCount: number } | null> {
    let deviceLimit: number
    try {
      const limits = await this.billingService.getUserLimits(
        userId?.toString(),
      )
      deviceLimit = limits?.deviceLimit ?? -1
    } catch (error) {
      console.error('assertDeviceLimitNotReached: failed to load limits', error)
      return null
    }

    if (deviceLimit == null || deviceLimit === -1) {
      return null
    }

    const filter: any = { user: userId, enabled: true }
    if (excludeDeviceId) {
      filter._id = { $ne: excludeDeviceId }
    }
    const activeDeviceCount = await this.deviceModel.countDocuments(filter)
    return activeDeviceCount >= deviceLimit ? { deviceLimit, activeDeviceCount } : null
  }

  async registerDevice(
    input: RegisterDeviceInputDTO,
    user: User,
    apiKeyId?: Types.ObjectId | string,
    phone: LinkHeaders = {},
  ): Promise<any> {
    // Mongoose 9.6's strict types collide on the reserved `model` field name
    // (it expects Mongoose's `Model<any>` shape, not the device's `model`
    // schema field). Cast the filter to bypass the type check; runtime
    // behavior is unchanged.
    const deviceFilter = {
      user: user._id,
      model: input.model,
      buildId: input.buildId,
    } as any
    const device = await this.deviceModel.findOne(deviceFilter)

    const now = new Date()
    const deviceData: any = { ...input, user }
    // The push token and the install that reported it are stored together
    delete deviceData.installId
    if (input.fcmToken) {
      const pushInstallId = cleanInstallId(input.installId)
      // Written for a build that sends an id. Cleared only when a call with
      // no id brings a different token, so another install holds it now.
      if (pushInstallId || (device?.pushInstallId && input.fcmToken !== device.fcmToken)) {
        deviceData.pushInstallId = pushInstallId
      }
    }
    // set-default is the only writer; there is no ValidationPipe to strip it
    delete deviceData.isDefault
    // The heartbeat is the only writer
    delete deviceData.closedNoticeIds
    // older builds serialize an unset versionCode as 0
    if (!deviceData.appVersionCode) delete deviceData.appVersionCode
    // normalizeOsFields owns these; raw OS metadata must never reach the display fields
    delete deviceData.os
    delete deviceData.osVersion
    delete deviceData.osApiLevel
    delete deviceData.osBuildFingerprint
    delete deviceData.osVersionSource
    Object.assign(
      deviceData,
      normalizeOsFields(input, device?.osVersionSource, device?.osVersion),
    )

    // Set default name to "brand model" if not provided
    if (!deviceData.name && input.brand && input.model) {
      deviceData.name = `${input.brand} ${input.model}`
    }

    // Handle simInfo if provided
    if (input.simInfo) {
      deviceData.simInfo = {
        ...input.simInfo,
        lastUpdated: input.simInfo.lastUpdated || now,
      }
    }

    if (input.fcmToken) {
      deviceData.fcmTokenUpdatedAt = now
      deviceData.fcmTokenInvalidatedAt = undefined
      deviceData.fcmTokenInvalidReason = undefined
    }

    // Part of the registration write, so it needs no stored value to compare
    Object.assign(deviceData, apiKeyUsageUpdate(undefined, apiKeyId))

    if (device && device.appVersionCode <= 11) {
      // re-enable path: updateDevice enforces the device limit on the
      // disabled -> enabled transition
      return await this.updateDevice(
        device._id.toString(),
        {
          ...deviceData,
          installId: input.installId,
          enabled: true,
        },
        { phone },
      )
    } else {
      Object.assign(deviceData, ownerUpdate(input, phone))
      for (const field of PUSH_REPORT_FIELDS) delete deviceData[field]
      if (reportsNoPush(input)) delete deviceData.fcmToken
      const pushInfo = pushInfoReport(input, now)
      if (pushInfo) deviceData.pushInfo = pushInfo
      // The first message can come before the first heartbeat
      if (typeof input.pullCapable === 'boolean') {
        deviceData.pullInfo = { pullCapable: input.pullCapable, lastUpdated: now }
      }
      await this.assertDeviceLimitNotReached(user._id, {
        installSource: installSourceFor(
          cleanAppInstallReport(input).installerPackage,
        ),
      })
      deviceData.enabled = input.enabled ?? true

      const existingDeviceCount = await this.deviceModel.countDocuments({
        user: user._id,
      })
      if (existingDeviceCount === 0) {
        deviceData.isDefault = true
      }

      // A new device starts its app version history in the create itself
      const installReport = cleanAppInstallReport(deviceData, now)
      delete deviceData.installerPackage
      delete deviceData.initiatingPackage
      delete deviceData.appLastUpdateTime
      const versionChange = appVersionHistoryChange(
        { createdAt: now },
        {
          versionCode: deviceData.appVersionCode,
          versionName: deviceData.appVersionName,
          ...installReport,
          appPackage: phone.appPackage,
        },
        now,
      )
      if (phone.appPackage) deviceData.appPackage = phone.appPackage
      if (versionChange.kind === 'append') {
        Object.assign(deviceData, versionChange.fields, {
          appVersionHistory: [versionChange.entry],
          appVersionLastSeenAt: now,
        })
      }

      const createdDevice = await this.deviceModel.create(deviceData)

      // The app re-registers on every launch, so this has to be idempotent.
      // markMilestone's $exists filter makes it a no-op after the first time.
      this.usersService
        .markMilestone(user._id, 'firstDeviceAt')
        .catch(() => undefined)

      // Keeps device-based notification targeting current without waiting for
      // the nightly sweep. Not awaited, like the milestone above, and it never
      // rejects, so it can neither slow nor fail a registration.
      this.userRollup.refreshQuietly(user._id)

      return createdDevice
    }
  }

  async getDevicesForUser(user: User): Promise<any> {
    // toJSON keeps the push credential out of the client response; it is read
    // to compute deliveryMode
    const devices = await this.deviceModel.find(
      { user: user._id },
      '-serial +apiKey +appPackage +installSource +phoneId +phoneSigner +replacedInstallAt +replacedInstallLastSeenAt +replacedInstallPackage',
    )
    const moves = moveStatuses(devices)

    const recordedKeyIds = devices
      .map((device) => device.apiKey)
      .filter((apiKeyId) => apiKeyId != null)
    const [activeKeyIds, signInKeyIds] = recordedKeyIds.length
      ? await Promise.all([
          this.authService.findActiveApiKeyIds(user._id, recordedKeyIds),
          this.authService.findSignInKeyIds(user._id, recordedKeyIds),
        ])
      : [new Set<string>(), new Set<string>()]

    // Lets the dashboard name the default alert time
    const offlineAlertDefaultMinutes = devices.length
      ? await this.deviceAlerts?.defaultOfflineAfterMinutes()
      : undefined

    // toJSON keeps schema defaults and drops the key id. Only a device whose
    // key is a phone sign-in key carries apiKeySource.
    return devices.map((device, index) => ({
      ...device.toJSON(),
      ...moves[index],
      ...(offlineAlertDefaultMinutes && { offlineAlertDefaultMinutes }),
      ...installFacts(device),
      apiKeyRevoked:
        device.apiKey != null && !activeKeyIds.has(String(device.apiKey)),
      ...(device.apiKey != null &&
        signInKeyIds.has(String(device.apiKey)) && { apiKeySource: DEVICE_LINK_KEY_SOURCE }),
      ...(device.enabled !== true &&
        turnedOffByAccount(device) && {
          disconnectedAt: device.turnedOffAt ?? null,
        }),
      // Tells an owner how often the device asks, and whether an update helps
      ...(deliveryMode(device) === 'poll' && this.pollFacts(device)),
    }))
  }

  private pollFacts(device: any) {
    const { pollIntervalSeconds, periodicJobMinutes, latestVersionCode } =
      deviceConfigFor(device)
    return {
      // The claim reply can ask every app to wait longer
      pollIntervalSeconds: Math.max(pollIntervalSeconds, claimRetryAfterSeconds()),
      // How often the app asks without its always-on service
      periodicJobMinutes,
      latestAppVersionCode: latestVersionCode,
    }
  }

  async getDeviceById(
    deviceId: string,
    userId?: string,
    projection?: string,
  ): Promise<any> {
    if (userId) {
      // Explicit casts so the scoped lookup never depends on schema-level
      // string casting.
      return await this.deviceModel.findOne(
        {
          _id: new Types.ObjectId(deviceId),
          user: new Types.ObjectId(userId),
        },
        projection,
      )
    }
    return await this.deviceModel.findById(deviceId, projection)
  }

  // Picks the device a deviceless send should go out from. An explicit id is
  // authorized here because the route has no :id param for CanModifyDevice.
  async resolveSenderDevice(user: User, deviceId?: string): Promise<any> {
    // An empty or malformed id must 400, not silently fall back to another device
    if (deviceId != null) {
      if (!Types.ObjectId.isValid(deviceId)) {
        throw new HttpException(
          { error: 'Invalid device id' },
          HttpStatus.BAD_REQUEST,
        )
      }

      const device = await this.deviceModel.findOne({
        _id: new Types.ObjectId(deviceId),
        user: user._id,
      })

      if (!device) {
        throw new HttpException(
          { error: 'Device not found' },
          HttpStatus.NOT_FOUND,
        )
      }

      // sendSMS reports a disabled device
      return device
    }

    const defaultDevice = await this.deviceModel.findOne({
      user: user._id,
      isDefault: true,
      enabled: true,
    })

    if (defaultDevice) {
      return defaultDevice
    }

    // BSON orders null/missing below dates, so never-heartbeated devices rank last
    const lastActiveDevice = await this.deviceModel
      .findOne({ user: user._id, enabled: true })
      .sort({ lastHeartbeat: -1, _id: -1 })

    if (lastActiveDevice) {
      return lastActiveDevice
    }

    throw new HttpException(
      {
        success: false,
        error: 'No enabled device found. Enable a device or pass a deviceId.',
      },
      HttpStatus.BAD_REQUEST,
    )
  }

  /**
   * The owner's switch and time for offline alerts on one device. Off also
   * closes the open alert, so its dashboard notice goes away. On drops an
   * episode the switch kept silent, and a new time drops one that waits to
   * repeat, so the next check decides again; a sent alert stays.
   */
  async setOfflineAlerts(
    deviceId: string,
    input: { enabled?: unknown; afterMinutes?: unknown },
  ): Promise<{
    offlineAlertsEnabled: boolean
    offlineAlertAfterMinutes: number | null
  }> {
    const enabled = input?.enabled
    const afterMinutes = input?.afterMinutes
    if (enabled === undefined && afterMinutes === undefined) {
      throw new HttpException(
        { error: 'Send enabled, afterMinutes or both' },
        HttpStatus.BAD_REQUEST,
      )
    }
    if (enabled !== undefined && typeof enabled !== 'boolean') {
      throw new HttpException(
        { error: 'enabled must be true or false' },
        HttpStatus.BAD_REQUEST,
      )
    }
    if (
      afterMinutes !== undefined &&
      afterMinutes !== null &&
      !isOwnOfflineAfter(afterMinutes)
    ) {
      const { min, max } = OWN_OFFLINE_AFTER_MINUTES
      throw new HttpException(
        {
          error: `afterMinutes must be a whole number from ${min} to ${max}, or null for the default`,
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    const dropped = [
      ...(enabled === true ? ['switch-off'] : []),
      ...(afterMinutes !== undefined ? ['repeat'] : []),
    ]
    const device = await this.deviceModel
      .findOneAndUpdate(
        { _id: deviceId },
        [
          {
            $set: {
              ...(enabled !== undefined && { offlineAlertsEnabled: enabled }),
              ...(afterMinutes !== undefined && {
                offlineAlertAfterMinutes: afterMinutes ?? '$$REMOVE',
              }),
              offlineAlert:
                enabled === false
                  ? '$$REMOVE'
                  : {
                      $cond: [
                        { $in: ['$offlineAlert.skipped', dropped] },
                        '$$REMOVE',
                        '$offlineAlert',
                      ],
                    },
            },
          },
        ],
        { updatePipeline: true, returnDocument: 'after' },
      )
      .select('offlineAlertsEnabled offlineAlertAfterMinutes')
      .lean()
    if (!device) {
      throw new HttpException(
        { error: 'Device not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    return {
      offlineAlertsEnabled: device.offlineAlertsEnabled !== false,
      offlineAlertAfterMinutes: device.offlineAlertAfterMinutes ?? null,
    }
  }

  async setDefaultDevice(deviceId: string): Promise<any> {
    const device = await this.deviceModel.findById(deviceId)

    if (!device) {
      throw new HttpException(
        {
          error: 'Device not found',
        },
        HttpStatus.NOT_FOUND,
      )
    }

    return await makeDefaultDevice(this.deviceModel, device, deviceId)
  }

  async updateDevice(
    deviceId: string,
    input: UpdateDeviceInputDTO,
    // apiKeyId: a phone sign-in key; requestKeyId: the request's API key of any kind;
    // phone: the request's headers
    {
      apiKeyId,
      requestKeyId,
      phone = {},
      noReopen = false,
      replacedKey = false,
    }: {
      apiKeyId?: Types.ObjectId | string
      requestKeyId?: Types.ObjectId | string
      phone?: LinkHeaders
      // Set on the one repeat after a reconnect lost a race
      noReopen?: boolean
      // A sign-in key revoked by a takeover: the device stays as it is
      replacedKey?: boolean
    } = {},
  ): Promise<any> {
    const original = input
    const device = await this.deviceModel.findById(deviceId, {
      ...APP_VERSION_HISTORY_PROJECTION,
      ...REPLACED_INSTALL_PROJECTION,
    })

    if (!device) {
      throw new HttpException(
        {
          error: 'Device not found',
        },
        HttpStatus.NOT_FOUND,
      )
    }

    // The install that lost the device by a takeover gets a 2xx and changes
    // nothing: no push address, no switch, no name, no version
    if (replacedKey) return this.deviceModel.findById(deviceId, '-fcmToken -serial')

    // A partial update that omits enabled must not flip a disabled device on
    if (input.enabled === undefined) delete input.enabled

    // enforce the device limit only on the disabled -> enabled transition so
    // routine updates of already-enabled devices are never blocked
    if (!device.enabled && input.enabled) {
      const reportedInstaller = cleanAppInstallReport(input).installerPackage
      await this.assertDeviceLimitNotReached(device.user as Types.ObjectId, {
        excludeDeviceId: device._id,
        // A call that only turns the device on reports no installer: use the stored one
        installSource:
          reportedInstaller !== undefined
            ? installSourceFor(reportedInstaller)
            : device.appVersionHistory?.at(-1)?.installSource ?? 'unknown',
      })
    }

    // The app reports its push address with a new working hand-made key after
    // a dashboard disconnect: the device is on again while the plan has room.
    // Only the install that owned the device then, when one was known. Over
    // the limit it stays off and keeps the record.
    const requestInstallId = phone.installId || cleanInstallId(input.installId)
    // A newer install took the device over: this call may still rename the
    // device, but not take its push address or report its version
    const replacedCaller = fromReplacedInstall(
      device,
      requestInstallId,
      !!apiKeyId,
    )
    if (replacedCaller) {
      input = { ...input }
      for (const field of REPLACED_INSTALL_DROPPED_FIELDS) delete input[field]
      // A call with an install id is the other app install, so its switch
      // does not turn the device on or off. A call without one may be the
      // dashboard or an API client, so it still can.
      if (requestInstallId) delete input.enabled
    }
    // While the record names another install, a call that does not turn the
    // device on or off cannot make itself the device's push address, owner
    // or key, so a later switch-on does not send to it
    const otherInstall =
      !apiKeyId &&
      input.enabled === undefined &&
      turnedOffByAccount(device) &&
      !!device.turnedOffInstallId &&
      requestInstallId !== device.turnedOffInstallId
    if (otherInstall) {
      input = { ...input }
      delete input.fcmToken
      delete input.installId
      for (const field of PUSH_REPORT_FIELDS) delete input[field]
    }
    // Without a push token, only a call that names its install speaks for the device
    const noPush = reportsNoPush(input)
    const speaksForDevice = !!input.fcmToken || (noPush && !!requestInstallId)
    const reopen =
      !noReopen &&
      input.enabled === undefined &&
      !!requestKeyId &&
      !apiKeyId &&
      speaksForDevice &&
      !device.enabled &&
      device.turnedOffBy === 'dashboard-disconnect' &&
      (!device.turnedOffInstallId || requestInstallId === device.turnedOffInstallId) &&
      !(await this.deviceLimitReached(device.user as Types.ObjectId, device._id))

    const now = new Date()
    const updateData: any = { ...input }
    if (reopen) updateData.enabled = true
    // The push token and the install that reported it are stored together
    delete updateData.installId
    if (input.fcmToken) {
      const pushInstallId = cleanInstallId(input.installId)
      // Written for a build that sends an id. Cleared only when a call with
      // no id brings a different token, so another install holds it now.
      if (pushInstallId || (device.pushInstallId && input.fcmToken !== device.fcmToken)) {
        updateData.pushInstallId = pushInstallId
      }
    }
    for (const field of PUSH_REPORT_FIELDS) delete updateData[field]
    // An empty token in the call never replaces a stored one
    if (noPush) delete updateData.fcmToken
    const dropToken = registrationDropsToken(input, device, requestInstallId)
    if (!noPush || requestInstallId) {
      Object.assign(
        updateData,
        underPrefix('pushInfo', pushInfoReport(input, now, device.pushInfo)),
      )
      const unavailableSince = pushUnavailableSince(input, device, dropToken, now)
      if (unavailableSince !== undefined) {
        updateData['pushInfo.unavailableSince'] = unavailableSince
      }
    }
    // A call that empties the token says nothing about the phone, so reports from
    // before it must not make the device poll
    const emptiesToken =
      !!device.fcmToken && input.fcmToken !== undefined && !input.fcmToken && !noPush
    if (emptiesToken) {
      for (const field of Object.keys(PUSH_REPORT_UNSET)) delete updateData[field]
    }
    const saysPullCapable = typeof input.pullCapable === 'boolean'
    if (saysPullCapable) {
      updateData['pullInfo.pullCapable'] = input.pullCapable
      updateData['pullInfo.lastUpdated'] = now
    }
    // The build the last heartbeat named may be older than the one that
    // registers, and the first message can come before the next heartbeat.
    // On a server without push the build of a call with a token decides too. A
    // call with a version alone may not come from the app that asks.
    const buildDecides = pushIsOff() && !!input.fcmToken && !saysPullCapable
    if (input.appVersionCode && (saysPullCapable || buildDecides)) {
      updateData['appVersionInfo.versionCode'] = input.appVersionCode
      if (input.appVersionName) {
        updateData['appVersionInfo.versionName'] = input.appVersionName
      }
      updateData['appVersionInfo.lastUpdated'] = now
    }
    // The stored "cannot claim" is of the build before this one. Without push
    // it would fail every message until the first heartbeat of the new build.
    const forgetsPullCapable =
      buildDecides &&
      !!input.appVersionCode &&
      device.pullInfo?.pullCapable === false &&
      input.appVersionCode !== deviceVersionCode(device)
    // set-default is the only writer; there is no ValidationPipe to strip it
    delete updateData.isDefault
    // The heartbeat is the only writer
    delete updateData.closedNoticeIds
    // older builds serialize an unset versionCode as 0
    if (!updateData.appVersionCode) delete updateData.appVersionCode
    // normalizeOsFields owns these; raw OS metadata must never reach the display fields
    delete updateData.os
    delete updateData.osVersion
    delete updateData.osApiLevel
    delete updateData.osBuildFingerprint
    delete updateData.osVersionSource
    Object.assign(
      updateData,
      normalizeOsFields(input, device.osVersionSource, device.osVersion),
    )

    // Handle simInfo if provided
    if (input.simInfo) {
      updateData.simInfo = {
        ...input.simInfo,
        lastUpdated: input.simInfo.lastUpdated || now,
      }
    }

    // The phone never sends simNumbers, so its updates leave them alone.
    // null means the same as absent.
    delete updateData.simNumbers
    if (input.simNumbers !== undefined && input.simNumbers !== null) {
      const merged = mergeSimNumbers(device.simNumbers, input.simNumbers)
      if (merged.ok === false) {
        throw new HttpException(
          {
            success: false,
            error: merged.error,
          },
          HttpStatus.BAD_REQUEST,
        )
      }
      updateData.simNumbers = merged.simNumbers
    }

    if (input.fcmToken && input.fcmToken !== device.fcmToken) {
      updateData.fcmTokenUpdatedAt = now
    }

    // Re-registration is the other path that can move the reported build, and
    // the rollup carries the oldest build on the account, which decides whether
    // an update prompt is shown.
    const appVersionChanged =
      updateData.appVersionCode !== undefined &&
      updateData.appVersionCode !== device.appVersionCode

    const installReport = cleanAppInstallReport(updateData, now)
    delete updateData.installerPackage
    delete updateData.initiatingPackage
    delete updateData.appLastUpdateTime
    const versionChange = appVersionHistoryChange(
      device,
      {
        versionCode: updateData.appVersionCode,
        versionName: updateData.appVersionName,
        ...installReport,
        appPackage: replacedCaller ? undefined : phone.appPackage,
      },
      now,
    )
    // Only a call that names its package changes the stored one; the
    // dashboard and API clients send none
    if (phone.appPackage && !replacedCaller)
      updateData.appPackage = phone.appPackage
    // A sign-in key revoked by a dashboard disconnect writes no history either
    const revokedKeyGuard = apiKeyId
      ? { turnedOffKeyId: { $ne: new Types.ObjectId(String(apiKeyId)) } }
      : {}
    if (await this.recordAppVersionHistory(versionChange, revokedKeyGuard)) {
      updateData.appVersionLastSeenAt = now
    }
    // The device's key: a sign-in key always, any other key when the app
    // reports its push address or that it has none. A script that renames the
    // device is not the app.
    const usedKeyId = apiKeyId ?? (speaksForDevice ? requestKeyId : undefined)
    // An accepted reconnect owns the device with the install id it sent,
    // in a header or, on builds that send none, in the body
    const owner = reopen ? { ...phone, installId: requestInstallId } : phone
    Object.assign(updateData, apiKeyUsageUpdate(undefined, usedKeyId), ownerUpdate(input, owner))

    const update = this.withFlapCount(
      this.tokenUpdate(device, input.fcmToken, updateData, dropToken),
      versionChange,
    )
    if (emptiesToken) {
      update.$unset = { ...(update.$unset as object), ...PUSH_REPORT_UNSET }
    }
    if (forgetsPullCapable) {
      update.$unset = { ...(update.$unset as object), 'pullInfo.pullCapable': 1 }
    }
    // The disconnect record ends when enabled is set any other way, and when
    // a phone connects by sign-in: the approval decided on or off
    // The app's switch still shows on after the link page turned the device
    // off, so switching it off there keeps the record
    const stillOff =
      updateData.enabled === false && device.enabled !== true && device.turnedOffBy === 'link-page'
    if ((updateData.enabled !== undefined && !stillOff) || apiKeyId) {
      update.$unset = { ...(update.$unset as object), ...DISCONNECT_RECORD_UNSET }
    }
    // A device turned off has no offline alert, so its banner goes too
    if (updateData.enabled === false) {
      update.$unset = { ...(update.$unset as object), offlineAlert: 1 }
    }

    // A call of the revoked key that passed auth just before the disconnect
    // changes nothing: a real reconnect always comes with a new key. Such a
    // late caller gets 200 with data null on purpose; its next call gets 401.
    // A reconnect writes only while the device is still in the disconnect
    // state it read; a change made meanwhile wins, and the update runs once
    // more on the fresh state, without the reconnect.
    const readState: Record<string, unknown> = reopen
      ? { enabled: false, turnedOffBy: 'dashboard-disconnect', turnedOffAt: device.turnedOffAt }
      : {}
    const guarded = apiKeyId || reopen
    const updated = guarded
      ? await this.deviceModel.findOneAndUpdate(
          { _id: deviceId, ...revokedKeyGuard, ...readState } as Record<string, unknown>,
          update,
          { returnDocument: 'after' },
        )
      : await this.deviceModel.findByIdAndUpdate(deviceId, update, {
          returnDocument: 'after',
        })
    if (reopen && !updated) {
      return this.updateDevice(deviceId, original, { apiKeyId, requestKeyId, phone, noReopen: true })
    }

    if (appVersionChanged) {
      this.userRollup.refreshQuietly(device.user as any)
    }

    return updated
  }

  // True when the request's main write should set appVersionLastSeenAt; a lost race is not retried
  private async recordAppVersionHistory(
    change: AppVersionHistoryChange,
    guard: Record<string, unknown> = {},
  ): Promise<boolean> {
    if (change.kind === 'none' || change.kind === 'flap') return change.seen
    try {
      const result = await this.deviceModel.updateOne({ ...change.filter, ...guard }, change.update, {
        updatePipeline: true,
        timestamps: false,
      })
      return (result?.matchedCount ?? 0) > 0
    } catch (error) {
      console.error('failed to record app version history', error)
      return false
    }
  }

  // A flap is counted in the write the request already does
  private withFlapCount(
    update: Record<string, unknown>,
    change: AppVersionHistoryChange,
  ): Record<string, unknown> {
    if (change.kind === 'flap') update.$inc = { appVersionFlapCount: 1 }
    return update
  }

  // Mongoose drops undefined keys from $set, so clearing an invalidation
  // needs $unset. Any reported token clears it, changed or not. dropToken is
  // set when the phone has no token any more.
  private tokenUpdate(
    device: { fcmTokenInvalidatedAt?: Date },
    fcmToken: string | undefined,
    updateData: Record<string, unknown>,
    dropToken = false,
  ) {
    const update: Record<string, unknown> = { $set: updateData }
    if (dropToken) update.$unset = { ...PUSH_TOKEN_UNSET }
    if (fcmToken && device.fcmTokenInvalidatedAt) {
      update.$unset = { fcmTokenInvalidatedAt: 1, fcmTokenInvalidReason: 1 }
    }
    return update
  }

  async deleteDevice(deviceId: string): Promise<any> {
    const device = await this.deviceModel.findById(deviceId).lean()

    if (!device) {
      throw new HttpException(
        {
          error: 'Device not found',
        },
        HttpStatus.NOT_FOUND,
      )
    }

    const id = new Types.ObjectId(deviceId)
    const written = await this.deviceTombstoneModel.updateOne(
      { deviceId: id },
      {
        $setOnInsert: {
          deviceId: id,
          userId: device.user,
          deletedAt: new Date(),
          device,
        },
      },
      { upsert: true },
    )

    try {
      await this.deviceModel.findByIdAndDelete(deviceId)
    } catch (error) {
      // The record must not outlive a delete that did not happen, or the
      // device reads as gone while it is still live. Only a record this call
      // created is taken back, and only while the device is still there: an
      // error raised after the delete landed leaves the record alone, since
      // that is the only copy of the device left.
      if (written.upsertedCount && (await this.deviceModel.exists({ _id: id }))) {
        await this.deviceTombstoneModel.deleteOne({ deviceId: id })
      }
      throw error
    }

    this.userRollup.refreshQuietly(device.user as any)
    void this.conversations?.removeDevice(device.user as Types.ObjectId, id)

    // A sign-in key must not outlive its device
    try {
      await this.authService.revokeSignInKeysOfDevice(id)
    } catch (error) {
      console.error('failed to revoke the sign-in keys of a deleted device', error)
    }

    return { success: true }
  }

  private calculateDelayFromScheduledAt(scheduledAt?: string): number | undefined {
    if (!scheduledAt) {
      return undefined
    }

    try {
      const scheduledDate = new Date(scheduledAt)
      
      // Check if date is valid
      if (isNaN(scheduledDate.getTime())) {
        throw new HttpException(
          {
            success: false,
            error: 'Invalid scheduledAt format. Must be a valid ISO 8601 date string.',
          },
          HttpStatus.BAD_REQUEST,
        )
      }

      const now = Date.now()
      const scheduledTime = scheduledDate.getTime()
      const delayMs = scheduledTime - now

      // Reject past dates
      if (delayMs < 0) {
        throw new HttpException(
          {
            success: false,
            error: 'scheduledAt must be a future date',
          },
          HttpStatus.BAD_REQUEST,
        )
      }

      return delayMs
    } catch (error) {
      if (error instanceof HttpException) {
        throw error
      }
      throw new HttpException(
        {
          success: false,
          error: 'Invalid scheduledAt format. Must be a valid ISO 8601 date string.',
        },
        HttpStatus.BAD_REQUEST,
      )
    }
  }

  // Records when each paced wave is due so the stale-status cron leaves
  // messages alone while they legitimately wait in the queue.
  private async stampDispatchDueAt(
    smsIds: Types.ObjectId[],
    plan: DispatchPlan,
    now: number,
  ): Promise<void> {
    const paced = plan.waves.length > 1 || plan.waves[0]?.delayMs > 0
    if (!paced || smsIds.length === 0) {
      return
    }
    await this.smsModel.bulkWrite(
      plan.waves.map((wave) => ({
        updateMany: {
          filter: { _id: { $in: smsIds.slice(wave.start, wave.end) } },
          update: { $set: { dispatchDueAt: new Date(now + wave.delayMs) } },
        },
      })),
      { ordered: false },
    )
  }

  // Adds count immediate messages to the device backlog in one atomic update
  // and returns how long to hold them. A pacing error never fails a send.
  private async reserveDeviceDispatch(
    device: { _id: any; smsSendDelaySeconds?: number },
    count: number,
  ): Promise<DispatchReservation> {
    if (count === 0 || !isDispatchPacingEnabled()) {
      return NO_RESERVATION
    }
    const now = new Date()
    const delayMs = resolveSendDelaySeconds(device.smsSendDelaySeconds) * 1000
    const waveSpanMs = this.smsQueueService.dispatchWaveSize() * delayMs
    try {
      const previous: any = await this.deviceModel.findOneAndUpdate(
        { _id: device._id },
        reserveDispatchUpdate(now, count, delayMs, waveSpanMs),
        {
          updatePipeline: true,
          returnDocument: 'before',
          timestamps: false,
          projection: { dispatchBusyUntil: 1, dispatchPriorityBusyUntil: 1 },
        },
      )
      const { backlogMs, pacingDelayMs } = resolvePacingDelay({
        count,
        now,
        waveSpanMs,
        previousBusyUntil: previous?.dispatchBusyUntil,
        previousPriorityBusyUntil: previous?.dispatchPriorityBusyUntil,
      })
      if (pacingDelayMs > 0) {
        console.log(
          `dispatch paced: device ${device._id}, count ${count}, backlogMs ${backlogMs}, pacingDelayMs ${pacingDelayMs}`,
        )
      }
      return {
        pacingDelayMs,
        reservedMs: count * delayMs,
        delayMs,
        busyUntil: new Date(now.getTime() + backlogMs + count * delayMs),
      }
    } catch (error) {
      console.error('failed to reserve device dispatch time', error)
      return NO_RESERVATION
    }
  }

  // Gives back busy time reserved for messages that were never queued. Jobs
  // a worker already picked up still run, so their time stays reserved.
  private async releaseDeviceDispatch(
    deviceId: any,
    reservation: DispatchReservation,
    keptJobs: Job[] = [],
  ): Promise<void> {
    const releaseMs =
      reservation.reservedMs - backlogMessagesIn(keptJobs) * reservation.delayMs
    if (releaseMs <= 0) {
      return
    }
    try {
      const now = new Date()
      await this.deviceModel.updateOne(
        { _id: deviceId, dispatchBusyUntil: { $gt: now } },
        releaseDispatchUpdate(now, releaseMs),
        { updatePipeline: true, timestamps: false },
      )
    } catch (error) {
      console.error('failed to release device dispatch time', error)
    }
  }

  // Bookkeeping after a send failed or a push went out. A failure here is
  // logged, so it cannot replace the answer the send already earned.
  private async quietly(step: string, work: () => unknown): Promise<void> {
    try {
      await work()
    } catch (error) {
      console.error(`failed to ${step}`, error)
    }
  }

  private async failUnsentMessages(
    filter: Record<string, unknown>,
    errorMessage: string,
    errorCode = DISPATCH_FAILED_ERROR_CODE,
  ): Promise<void> {
    try {
      const failedAt = new Date()
      await this.smsModel.updateMany(
        { ...filter, status: 'pending' } as any,
        [
          literalSetStage({
            status: 'failed',
            failedAt,
            errorCode,
            errorMessage,
          }),
          errorHistoryAppend(
            { code: errorCode, message: errorMessage, source: 'server' },
            failedAt,
          ),
        ],
        { updatePipeline: true },
      )
    } catch (error) {
      console.error('failed to mark unsent messages as failed', error)
    }
  }

  // A direct send to a device no push and no claim can reach fails at once
  private async failUnreachable(smsBatchId: Types.ObjectId): Promise<void> {
    await this.failUnsentMessages(
      { smsBatch: smsBatchId },
      PUSH_UNAVAILABLE_MESSAGE,
      PUSH_UNAVAILABLE_ERROR_CODE,
    )
    await this.quietly('record the sms batch error', () =>
      this.smsBatchModel.findByIdAndUpdate(smsBatchId, {
        $set: { error: PUSH_UNAVAILABLE_MESSAGE },
      }),
    )
    await this.batchStatus.refresh([smsBatchId])
  }

  // A direct send to a device in poll mode: its next claim takes the messages
  private async leaveMessagesForClaim(
    device: any,
    smsIds: Types.ObjectId[],
    smsBatchId: Types.ObjectId,
  ) {
    const { mark, filter, update } = leaveForClaim(smsIds, device, new Date())
    await this.deviceModel.updateOne({ _id: device._id }, mark, { timestamps: false })
    await this.smsModel.updateMany(filter, update)
    await this.batchStatus.refresh([smsBatchId])
    return {
      success: true,
      message: 'SMS waits for the device to collect it',
      smsBatchId,
      recipientCount: smsIds.length,
    }
  }

  // A direct send moves each accepted push to dispatched, as the queue
  // processor does. smsIds[i] is the message pushed by response.responses[i].
  private async markPushedMessagesDispatched(
    smsIds: Types.ObjectId[],
    response: BatchResponse,
  ): Promise<void> {
    const now = new Date()
    const writes = response.responses.flatMap((result, i) => {
      if (!result.success || !smsIds[i]) return []
      // The skip path fakes a response, so its sentinel is not an id
      const fcmMessageId =
        result.messageId && result.messageId !== FCM_SEND_SKIPPED_ERROR_CODE
          ? result.messageId
          : undefined
      return [
        {
          updateOne: {
            // The phone may report before this write lands, and an
            // interrupted send stays unknown: the phone won't resend it
            filter: {
              _id: smsIds[i],
              status: { $in: ['pending', 'dispatched', 'unknown'] },
              errorCode: { $ne: SEND_INTERRUPTED_ERROR_CODE },
            },
            update: {
              $set: {
                status: 'dispatched',
                dispatchedAt: now,
                ...(fcmMessageId && { 'metadata.fcmMessageId': fcmMessageId }),
              },
              $inc: { dispatchAttempts: 1 },
            },
          },
        },
      ]
    })
    if (writes.length === 0) return
    // The pushes went out, so a failed write must not fail the send
    try {
      await this.smsModel.bulkWrite(writes as any, { ordered: false })
    } catch (error) {
      console.error('failed to mark pushed messages as dispatched', error)
    }
  }

  // entry names the bulk entry, as in messages[2]
  private resolveSimRequestOrThrow(device: any, smsData: SMSData, entry?: string) {
    const sim = resolveSimRequest(device, smsData)
    if (sim.ok === false) {
      const namesField = /^sim(SlotIndex|SubscriptionId)? /.test(sim.error)
      throw new HttpException(
        {
          success: false,
          error: entry
            ? `${entry}${namesField ? '.' : ': '}${sim.error}`
            : sim.error,
        },
        HttpStatus.BAD_REQUEST,
      )
    }
    return sim
  }

  // One queued outgoing message, as every bulk path stores it
  private queuedSmsDocument(
    device: any,
    smsBatchId: Types.ObjectId,
    sim: { stored: Record<string, any>; metadata: Record<string, any> },
    queuedAppVersion: Record<string, any>,
    input: {
      recipient: string
      message: string
      contactNumber?: string
      _id?: Types.ObjectId
    },
  ): Record<string, any> {
    return {
      ...(input._id && { _id: input._id }),
      user: device.user,
      device: device._id,
      smsBatch: smsBatchId,
      message: input.message,
      type: SMSType.SENT,
      recipient: input.recipient,
      ...(input.contactNumber && { contactNumber: input.contactNumber }),
      requestedAt: new Date(),
      status: 'pending',
      ...sim.stored,
      metadata: { ...queuedAppVersion, ...sim.metadata },
    }
  }

  // The push that carries one message to the phone
  private smsPushMessage(
    device: any,
    smsId: Types.ObjectId,
    smsBatchId: Types.ObjectId,
    input: {
      recipient: string
      message: string
      sim: SimPayload
      scheduledAt?: string
    },
  ): Message {
    const smsData = {
      smsId,
      smsBatchId,
      message: input.message,
      recipients: [input.recipient],
      ...input.sim,

      // Legacy fields to be removed in the future
      smsBody: input.message,
      receivers: [input.recipient],
    }
    return {
      data: pushData(device, { smsData: JSON.stringify(smsData) }),
      token: device.fcmToken,
      android: smsAndroidConfig(input.scheduledAt),
    }
  }

  /**
   * Queues pushes grouped by scheduled time (undefined is now). Plans and
   * stamps every group first, then enqueues, so a failure before the queue
   * step leaves no live jobs and one during it rolls back the jobs already
   * added. run collects what the caller must undo on failure.
   */
  private async queueMessageGroups(
    device: any,
    deviceId: string,
    smsBatchId: string,
    entries: Array<{
      message: Message
      scheduledTime?: number
      smsId: Types.ObjectId
    }>,
    run: QueueRun,
    jobData?: Record<string, unknown>,
  ): Promise<{
    queuedAt: number
    multiWave: boolean
    projectedCompletionMs: number
  }> {
    const messagesBySchedule = new Map<
      number | undefined,
      { messages: Message[]; smsIds: Types.ObjectId[] }
    >()
    for (const { message, scheduledTime, smsId } of entries) {
      if (!messagesBySchedule.has(scheduledTime)) {
        messagesBySchedule.set(scheduledTime, { messages: [], smsIds: [] })
      }
      const group = messagesBySchedule.get(scheduledTime)!
      group.messages.push(message)
      group.smsIds.push(smsId)
    }

    // Only the immediate group counts in the device backlog
    run.reservation = await this.reserveDeviceDispatch(
      device,
      messagesBySchedule.get(undefined)?.messages.length ?? 0,
    )

    const queuedAt = Date.now()
    let multiWave = run.reservation.pacingDelayMs > 0
    let projectedCompletionMs = 0
    const plannedGroups: Array<{
      messages: Message[]
      delayMs?: number
      plan: DispatchPlan
    }> = []
    for (const [scheduledTime, group] of messagesBySchedule.entries()) {
      const delayMs =
        scheduledTime === undefined
          ? undefined
          : Math.max(0, scheduledTime - queuedAt)
      const plan = this.smsQueueService.planSendSmsJob(
        group.messages.length,
        delayMs,
        device.smsSendDelaySeconds,
        delayMs === undefined ? run.reservation.pacingDelayMs : 0,
      )
      await this.stampDispatchDueAt(group.smsIds, plan, queuedAt)
      plannedGroups.push({ messages: group.messages, delayMs, plan })
      multiWave = multiWave || plan.waves.length > 1
      projectedCompletionMs = Math.max(
        projectedCompletionMs,
        plan.projectedCompletionMs,
      )
    }

    for (const { messages: groupMessages, delayMs, plan } of plannedGroups) {
      try {
        run.addedJobs.push(
          ...(await this.smsQueueService.addSendSmsJob(
            deviceId,
            groupMessages,
            smsBatchId,
            delayMs,
            device.smsSendDelaySeconds,
            plan,
            delayMs === undefined ? run.reservation.delayMs : 0,
            jobData,
          )),
        )
      } catch (e) {
        const removed = await this.smsQueueService.removeJobs(run.addedJobs)
        run.keptJobs.push(
          ...run.addedJobs.filter((job) => !removed.includes(job)),
          ...jobsKeptAfter(e),
        )
        throw e
      }
    }

    return { queuedAt, multiWave, projectedCompletionMs }
  }

  /**
   * Stores one chunk of a bulk job's messages and hands them to the wave
   * queue. A message an earlier run stored is queued again only while no
   * wave took it, so a run that stopped between the insert and the queue
   * loses nothing and a repeated run never sends twice. Returns how many
   * messages were queued.
   */
  async queueBulkJobMessages(input: BulkJobQueueInput): Promise<number> {
    const { device, smsBatchId, sim } = input
    const queuedAppVersion = appVersionMetadata(device)
    // Set here, so the conversations get the stored time
    const createdAt = new Date()
    // Lets a phone claim skip the unsent rows of a paused job
    const bulkJob = Types.ObjectId.isValid(input.bulkJobId)
      ? new Types.ObjectId(input.bulkJobId)
      : undefined
    const documents = input.messages.map((entry) => {
      const doc = this.queuedSmsDocument(
        device,
        smsBatchId,
        sim,
        queuedAppVersion,
        {
          _id: entry.smsId,
          recipient: entry.recipient,
          message: entry.message,
          contactNumber: entry.contactNumber,
        },
      )
      doc.createdAt = createdAt
      if (bulkJob) doc.metadata = { ...doc.metadata, bulkJob }
      if (entry.cancelReason) {
        doc.status = 'cancelled'
        doc.cancelledAt = createdAt
        doc.errorMessage = entry.cancelReason
      }
      return doc
    })
    const skipped = await insertSkippingDuplicates(this.smsModel, documents)
    // A skipped row an earlier run stored but did not queue is recorded
    // again with its stored time, in case that run stopped before it
    const unsentRows =
      skipped.size === 0
        ? []
        : await this.smsModel
            .find(
              {
                _id: { $in: [...skipped] },
                ...UNSENT,
                [PARKED]: { $exists: false },
              } as any,
              {
                _id: 1,
                user: 1,
                device: 1,
                contactNumber: 1,
                type: 1,
                createdAt: 1,
              },
            )
            .lean()
    const unsent = new Set(unsentRows.map((row) => String(row._id)))
    void this.conversations?.recordMessages([
      ...documents.filter((doc) => !skipped.has(String(doc._id))),
      ...unsentRows,
    ] as any)
    const toQueue = input.messages.filter(
      (entry) =>
        !entry.cancelReason &&
        (!skipped.has(String(entry.smsId)) || unsent.has(String(entry.smsId))),
    )
    await this.queueBulkEntries(input, toQueue)
    return toQueue.length
  }

  /** Queues stored messages of a bulk job again, as after a resume. */
  async requeueBulkJobMessages(input: BulkJobQueueInput): Promise<void> {
    await this.queueBulkEntries(input, input.messages)
  }

  private async queueBulkEntries(
    input: BulkJobQueueInput,
    messages: BulkJobQueueInput['messages'],
  ): Promise<void> {
    if (messages.length === 0) return
    const { device, smsBatchId, sim } = input
    // A chunk starts after the chunks before it. Once that time is past, it
    // goes now, paced by the device backlog.
    const startAt = input.scheduledAt
      ? input.scheduledAt.getTime() + (input.scheduledOffsetMs ?? 0)
      : 0
    const scheduledTime = startAt > Date.now() ? startAt : undefined
    const scheduledAt =
      scheduledTime === undefined
        ? undefined
        : new Date(scheduledTime).toISOString()
    const entries = messages.map((entry) => ({
      smsId: entry.smsId,
      scheduledTime,
      message: this.smsPushMessage(device, entry.smsId, smsBatchId, {
        recipient: entry.recipient,
        message: entry.message,
        sim: sim.payload,
        scheduledAt,
      }),
    }))

    const run = newQueueRun()
    try {
      await this.queueMessageGroups(
        device,
        String(device._id),
        smsBatchId.toString(),
        entries,
        run,
        { bulkJobId: input.bulkJobId },
      )
    } catch (e) {
      // The rows stay pending for the next try of the chunk
      await this.quietly('release the device backlog', () =>
        this.releaseDeviceDispatch(device._id, run.reservation, run.keptJobs),
      )
      throw e
    }
  }

  async sendSMS(
    deviceId: string,
    smsData: SendSMSInputDTO,
    requestDetails?: BatchRequestDetails,
  ): Promise<any> {
    const device = await this.deviceModel.findById(deviceId)

    if (!device?.enabled) {
      throw new HttpException(
        {
          success: false,
          error: 'Device does not exist or is not enabled',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    const message = smsData.message || smsData.smsBody
    const recipients = smsData.recipients || smsData.receivers

    if (!message) {
      throw new HttpException(
        {
          success: false,
          error: 'Message cannot be blank',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    if (!Array.isArray(recipients) || recipients.length === 0) {
      throw new HttpException(
        {
          success: false,
          error: 'Invalid recipients',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    assertValidRecipients(recipients)
    assertMessageFits(message)

    const sim = this.resolveSimRequestOrThrow(device, smsData)

    // Calculate delay from scheduledAt if provided
    const delayMs = this.calculateDelayFromScheduledAt(smsData.scheduledAt)

    // Validate that scheduling requires queue to be enabled
    if (delayMs !== undefined && !this.smsQueueService.isQueueEnabled()) {
      throw new HttpException(
        {
          success: false,
          error: 'SMS scheduling requires queue to be enabled',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    await this.billingService.canPerformAction(
      device.user.toString(),
      'send_sms',
      recipients.length,
    )

    // TODO: Implement a queue to send the SMS if recipients are too many

    const warning = reportsSmsPermissionOff(device, new Date())
      ? {
          code: 'SMS_PERMISSION_MISSING',
          message:
            'The textbee app on this phone last reported the SMS permission as off. The message fails if it is still off.',
        }
      : undefined

    let smsBatch: SMSBatch

    try {
      smsBatch = await this.smsBatchModel.create({
        user: device.user,
        device: device._id,
        message,
        recipientCount: recipients.length,
        recipientPreview: this.getRecipientsPreview(recipients),
        status: 'pending',
        ...requestDetails,
      })
    } catch (e) {
      throw new HttpException(
        {
          success: false,
          error: 'Failed to create SMS batch',
          additionalInfo: e,
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    const fcmMessages: Message[] = []
    const smsIds: Types.ObjectId[] = []
    const createdSms: any[] = []

    const contactCountry = simCountryIso(device, sim.stored)
    for (let recipient of recipients) {
      recipient = recipient.replace(/\s+/g, "")
      const contactNumber = toContactNumber(recipient, contactCountry)
      const sms = await this.smsModel.create({
        user: device.user,
        device: device._id,
        smsBatch: smsBatch._id,
        message: message,
        type: SMSType.SENT,
        recipient,
        ...(contactNumber && { contactNumber }),
        requestedAt: new Date(),
        status: 'pending',
        ...sim.stored,
        // The build the device was on when queued; the status report replaces it
        metadata: { ...appVersionMetadata(device), ...sim.metadata },
      })
      const updatedSMSData = {
        smsId: sms._id,
        smsBatchId: smsBatch._id,
        message,
        recipients: [recipient],
        ...sim.payload,

        // Legacy fields to be removed in the future
        smsBody: message,
        receivers: [recipient],
      }
      const stringifiedSMSData = JSON.stringify(updatedSMSData)

      const fcmMessage: Message = {
        data: pushData(device, { smsData: stringifiedSMSData }),
        token: device.fcmToken,
        android: smsAndroidConfig(smsData.scheduledAt),
      }
      fcmMessages.push(fcmMessage)
      smsIds.push(sms._id)
      createdSms.push(sms)
    }
    void this.conversations?.recordMessages(createdSms)

    // Check if we should use the queue
    if (this.smsQueueService.isQueueEnabled()) {
      let reservation = NO_RESERVATION
      try {
        // Update batch status to processing
        await this.smsBatchModel.findByIdAndUpdate(smsBatch._id, {
          $set: { status: 'processing' },
        })

        // Scheduled sends are not counted in the device backlog
        reservation = await this.reserveDeviceDispatch(
          device,
          delayMs === undefined ? fcmMessages.length : 0,
        )

        // Persist the wave plan first so a write failure leaves no live jobs
        const queuedAt = Date.now()
        const plan = this.smsQueueService.planSendSmsJob(
          fcmMessages.length,
          delayMs,
          device.smsSendDelaySeconds,
          reservation.pacingDelayMs,
        )
        await this.stampDispatchDueAt(smsIds, plan, queuedAt)
        await this.smsQueueService.addSendSmsJob(
          deviceId,
          fcmMessages,
          smsBatch._id.toString(),
          delayMs,
          device.smsSendDelaySeconds,
          plan,
          reservation.delayMs,
        )

        return {
          success: true,
          message: 'SMS added to queue for processing',
          smsBatchId: smsBatch._id,
          recipientCount: recipients.length,
          ...((plan.waves.length > 1 || reservation.pacingDelayMs > 0) && {
            estimatedCompletionAt: estimateCompletion(
              queuedAt + plan.projectedCompletionMs,
              reservation,
            ),
          }),
          ...(warning && { warning }),
        }
      } catch (e) {
        // Jobs that could not be rolled back still send. Decided before the
        // cleanup, so a cleanup failure cannot change the answer.
        const Failure =
          jobsKeptAfter(e).length > 0 ? PartiallySentError : HttpException
        await this.quietly('release the device backlog', () =>
          this.releaseDeviceDispatch(device._id, reservation, jobsKeptAfter(e)),
        )
        await this.quietly('record the sms batch error', () =>
          this.smsBatchModel.findByIdAndUpdate(smsBatch._id, {
            $set: { error: e.message },
          }),
        )
        await this.quietly('fail unsent messages', () =>
          this.failUnsentMessages({ smsBatch: smsBatch._id }, e.message),
        )
        await this.quietly('refresh the sms batch', () =>
          this.batchStatus.refresh([smsBatch._id]),
        )

        throw new Failure(
          {
            success: false,
            error: 'Failed to add SMS to queue',
            additionalInfo: e,
          },
          HttpStatus.INTERNAL_SERVER_ERROR,
        )
      }
    }

    const skipped = shouldSkipFcmSend(device.user, deviceId)
    if (!skipped && deviceIsUnreachable(device)) {
      await this.failUnreachable(smsBatch._id)
      throw new HttpException(
        {
          success: false,
          error: PUSH_UNAVAILABLE_MESSAGE,
          errorCode: PUSH_UNAVAILABLE_ERROR_CODE,
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    let pushed = false
    try {
      if (!skipped && deliveryMode(device) === 'poll') {
        const left = await this.leaveMessagesForClaim(device, smsIds, smsBatch._id)
        return { ...left, ...(warning && { warning }) }
      }
      const response = skipped
        ? skippedBatchResponse(fcmMessages.length)
        : await firebaseAdmin.messaging().sendEach(fcmMessages)

      console.log(response)

      if (skipped) {
        await this.smsModel.updateMany(
          { smsBatch: smsBatch._id },
          { $set: { errorCode: FCM_SEND_SKIPPED_ERROR_CODE } },
        )
      }

      if (response.successCount === 0) {
        throw new HttpException(
          {
            success: false,
            error: 'Failed to send SMS',
            additionalInfo: response,
          },
          HttpStatus.BAD_REQUEST,
        )
      }
      pushed = true

      await this.markPushedMessagesDispatched(smsIds, response)

      this.deviceModel
        .findByIdAndUpdate(deviceId, {
          $inc: { sentSMSCount: response.successCount },
        })
        .exec()
        .catch((e) => {
          console.log('Failed to update sentSMSCount')
          console.log(e)
        })

      // sentSMSCount is read before the increment above, so a zero here means
      // this send is the account's first.
      if (device.sentSMSCount === 0 && response.successCount > 0) {
        this.usersService
          .markMilestone(userIdOf(device.user), 'firstSmsAt')
          .catch(() => undefined)
      }

      await this.batchStatus.refresh([smsBatch._id])

      // Same fields as the queued response, plus the push results
      return {
        ...response,
        success: true,
        message: 'SMS pushed to the device',
        smsBatchId: smsBatch._id,
        recipientCount: recipients.length,
        ...(warning && { warning }),
      }
    } catch (e) {
      // After a push went out, a retry would send it again
      const Failure = pushed ? PartiallySentError : HttpException
      // Nothing reached the phone, so the messages still pending have failed
      await this.quietly('fail unsent messages', () =>
        this.failUnsentMessages({ smsBatch: smsBatch._id }, e.message),
      )
      await this.smsBatchModel
        .findByIdAndUpdate(smsBatch._id, { $set: { error: e.message } })
        .exec()
        .catch(() => {
          console.error('failed to record the sms batch error')
        })
      await this.quietly('refresh the sms batch', () =>
        this.batchStatus.refresh([smsBatch._id]),
      )
      throw new Failure(
        {
          success: false,
          error: 'Failed to send SMS',
          additionalInfo: e,
        },
        HttpStatus.BAD_REQUEST,
      )
    }
  }

  async sendBulkSMS(
    deviceId: string,
    body: SendBulkSMSInputDTO,
    requestDetails?: BatchRequestDetails,
  ): Promise<any> {
    const device = await this.deviceModel.findById(deviceId)

    if (!device?.enabled) {
      throw new HttpException(
        {
          success: false,
          error: 'Device does not exist or is not enabled',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    if (
      !Array.isArray(body.messages) ||
      body.messages.length === 0 ||
      body.messages.some((m) => !Array.isArray(m?.recipients)) ||
      body.messages.map((m) => m.recipients).flat().length === 0
    ) {
      throw new HttpException(
        {
          success: false,
          error: 'Invalid message list',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    // Ignoring it would send the whole batch from the default SIM
    if (parseSim((body as { sim?: unknown }).sim) !== undefined) {
      throw new HttpException(
        { success: false, error: SIM_ON_BULK_REQUEST_ERROR },
        HttpStatus.BAD_REQUEST,
      )
    }

    assertValidRecipients(body.messages.flatMap((m) => m.recipients))

    // Every entry the loop below sends is checked before anything is billed
    // or created; entries it skips are not
    const sims = body.messages.map((m, index) => {
      if (!m.message || m.recipients.length === 0) return undefined
      assertMessageFits(m.message, `messages[${index}].message`)
      return this.resolveSimRequestOrThrow(device, m, `messages[${index}]`)
    })

    await this.billingService.canPerformAction(
      device.user.toString(),
      'bulk_send_sms',
      body.messages.map((m) => m.recipients).flat().length,
    )

    // Check if any message has scheduledAt and validate queue is enabled
    const hasScheduledMessages = body.messages.some((m) => m.scheduledAt)
    if (hasScheduledMessages && !this.smsQueueService.isQueueEnabled()) {
      throw new HttpException(
        {
          success: false,
          error: 'SMS scheduling requires queue to be enabled',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    const { messageTemplate, messages } = body

    const smsBatch = await this.smsBatchModel.create({
      user: device.user,
      device: device._id,
      message: messageTemplate,
      recipientCount: messages
        .map((m) => m.recipients.length)
        .reduce((a, b) => a + b, 0),
      recipientPreview: this.getRecipientsPreview(
        messages.map((m) => m.recipients).flat(),
      ),
      status: 'pending',
      ...requestDetails,
    })

    // Track FCM messages with their calculated delays for grouping
    const fcmMessagesWithDelays: Array<{
      message: Message
      scheduledTime?: number
      smsId: Types.ObjectId
    }> = []
    // The build the device was on when queued; the status report replaces it
    const queuedAppVersion = appVersionMetadata(device)
    const smsDocumentsToInsert: Array<Record<string, any>> = []
    const smsToFcmMetadata: Array<{
      recipient: string
      message: string
      sim: SimPayload
      scheduledTime?: number
      scheduledAt?: string
    }> = []

    for (const [index, smsData] of messages.entries()) {
      const sim = sims[index]
      const message = smsData.message
      const recipients = smsData.recipients

      if (!message) {
        continue
      }

      if (!Array.isArray(recipients) || recipients.length === 0) {
        continue
      }

      // Validates scheduledAt; the queue delay itself is computed per group
      // right before enqueueing so equal times share one wave plan
      const delayMs = this.calculateDelayFromScheduledAt(smsData.scheduledAt)
      const scheduledTime =
        delayMs === undefined
          ? undefined
          : new Date(smsData.scheduledAt).getTime()

      const contactCountry = simCountryIso(device, sim.stored)
      for (let recipient of recipients) {
        recipient = recipient.replace(/\s+/g, "")
        smsDocumentsToInsert.push(
          this.queuedSmsDocument(device, smsBatch._id, sim, queuedAppVersion, {
            recipient,
            message,
            contactNumber: toContactNumber(recipient, contactCountry),
          }),
        )
        smsToFcmMetadata.push({
          recipient,
          message,
          sim: sim.payload,
          scheduledTime,
          scheduledAt: smsData.scheduledAt,
        })
      }
    }

    const insertChunkSize = 500
    const insertedSmsDocs: any[] = []
    const hasInsertMany = typeof (this.smsModel as any).insertMany === 'function'
    for (let i = 0; i < smsDocumentsToInsert.length; i += insertChunkSize) {
      const chunk = smsDocumentsToInsert.slice(i, i + insertChunkSize)
      if (hasInsertMany) {
        const insertedChunk = await (this.smsModel as any).insertMany(chunk, { ordered: true })
        insertedSmsDocs.push(...insertedChunk)
        void this.conversations?.recordMessages(insertedChunk)
        continue
      }

      // Fallback for mocked/non-standard models that don't expose insertMany
      const createdChunk: any[] = []
      for (const smsDocument of chunk) {
        createdChunk.push(await this.smsModel.create(smsDocument))
      }
      insertedSmsDocs.push(...createdChunk)
      void this.conversations?.recordMessages(createdChunk)
    }

    if (insertedSmsDocs.length !== smsToFcmMetadata.length) {
      throw new HttpException(
        {
          success: false,
          error: 'Failed to map created SMS records to queue payload',
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      )
    }

    for (let i = 0; i < insertedSmsDocs.length; i++) {
      const sms = insertedSmsDocs[i]
      const metadata = smsToFcmMetadata[i]
      fcmMessagesWithDelays.push({
        message: this.smsPushMessage(device, sms._id, smsBatch._id, metadata),
        scheduledTime: metadata.scheduledTime,
        smsId: sms._id,
      })
    }

    // Check if we should use the queue
    if (this.smsQueueService.isQueueEnabled()) {
      const run = newQueueRun()
      try {
        await this.smsBatchModel.findByIdAndUpdate(smsBatch._id, {
          $set: { status: 'processing' },
        })

        const { queuedAt, multiWave, projectedCompletionMs } =
          await this.queueMessageGroups(
            device,
            deviceId,
            smsBatch._id.toString(),
            fcmMessagesWithDelays,
            run,
          )

        return {
          success: true,
          message: 'Bulk SMS added to queue for processing',
          smsBatchId: smsBatch._id,
          recipientCount: messages.map((m) => m.recipients).flat().length,
          ...(multiWave && {
            estimatedCompletionAt: estimateCompletion(
              queuedAt + projectedCompletionMs,
              run.reservation,
            ),
          }),
        }
      } catch (e) {
        // Jobs that could not be rolled back still send. Decided before the
        // cleanup, so a cleanup failure cannot change the answer.
        const Failure =
          run.keptJobs.length > 0 ? PartiallySentError : HttpException
        await this.quietly('release the device backlog', () =>
          this.releaseDeviceDispatch(device._id, run.reservation, run.keptJobs),
        )
        await this.quietly('record the sms batch error', () =>
          this.smsBatchModel.findByIdAndUpdate(smsBatch._id, {
            $set: { error: e.message },
          }),
        )
        await this.quietly('fail unsent messages', () =>
          this.failUnsentMessages({ smsBatch: smsBatch._id }, e.message),
        )
        await this.quietly('refresh the sms batch', () =>
          this.batchStatus.refresh([smsBatch._id]),
        )

        throw new Failure(
          {
            success: false,
            error: 'Failed to add bulk SMS to queue',
            additionalInfo: e,
          },
          HttpStatus.INTERNAL_SERVER_ERROR,
        )
      }
    }

    // For non-queue path, convert back to simple array
    const fcmMessages = fcmMessagesWithDelays.map(({ message }) => message)
    const fcmMessagesBatches = fcmMessages.map((m) => [m])
    const fcmResponses: BatchResponse[] = []
    const skipped = shouldSkipFcmSend(device.user, deviceId)
    if (!skipped && deviceIsUnreachable(device)) {
      await this.failUnreachable(smsBatch._id)
      return {
        success: false,
        successCount: 0,
        failureCount: fcmMessages.length,
        fcmResponses: fcmMessages.map(() => ({
          successCount: 0,
          failureCount: 1,
          responses: [
            {
              success: false,
              error: { code: PUSH_UNAVAILABLE_ERROR_CODE, message: PUSH_UNAVAILABLE_MESSAGE },
            },
          ],
        })),
      }
    }
    if (!skipped && deliveryMode(device) === 'poll') {
      try {
        return await this.leaveMessagesForClaim(
          device,
          fcmMessagesWithDelays.map(({ smsId }) => smsId),
          smsBatch._id,
        )
      } catch (e) {
        await this.quietly('fail unsent messages', () =>
          this.failUnsentMessages({ smsBatch: smsBatch._id }, e.message),
        )
        await this.quietly('record the sms batch error', () =>
          this.smsBatchModel.findByIdAndUpdate(smsBatch._id, { $set: { error: e.message } }),
        )
        await this.batchStatus.refresh([smsBatch._id])
        throw new HttpException(
          { success: false, error: 'Failed to send SMS', additionalInfo: e },
          HttpStatus.BAD_REQUEST,
        )
      }
    }

    if (skipped) {
      await this.smsModel.updateMany(
        { smsBatch: smsBatch._id },
        { $set: { errorCode: FCM_SEND_SKIPPED_ERROR_CODE } },
      )
    }

    // fcmMessagesBatches holds one message per entry, so anything inside this
    // loop runs once per recipient. The milestone is tracked outside it.
    let isFirstSmsForAccount = device.sentSMSCount === 0

    for (const batch of fcmMessagesBatches) {
      try {
        const response = skipped
          ? skippedBatchResponse(batch.length)
          : await firebaseAdmin.messaging().sendEach(batch)

        console.log(response)
        fcmResponses.push(response)

        this.deviceModel
          .findByIdAndUpdate(deviceId, {
            $inc: { sentSMSCount: response.successCount },
          })
          .exec()
          .catch((e) => {
            console.log('Failed to update sentSMSCount')
            console.log(e)
          })

        if (isFirstSmsForAccount && response.successCount > 0) {
          isFirstSmsForAccount = false
          this.usersService
            .markMilestone(userIdOf(device.user), 'firstSmsAt')
            .catch(() => undefined)
        }

      } catch (e) {
        console.log('Failed to send SMS: FCM')
        console.log(e)

        const smsIds = batch
          .map((m) => {
            try {
              return JSON.parse(m.data.smsData).smsId
            } catch {
              return undefined
            }
          })
          .filter(Boolean)
        // Earlier entries may have gone out, so this must not throw
        await this.quietly('fail unsent messages', () =>
          this.failUnsentMessages({ _id: { $in: smsIds } }, e.message),
        )
        this.smsBatchModel
          .findByIdAndUpdate(smsBatch._id, { $set: { error: e.message } })
          .exec()
          .catch(() => {
            console.error('failed to record the sms batch error')
          })
      }
    }

    await this.quietly('refresh the sms batch', () =>
      this.batchStatus.refresh([smsBatch._id]),
    )

    const successCount = fcmResponses.reduce(
      (acc, m) => acc + m.successCount,
      0,
    )
    const failureCount = fcmResponses.reduce(
      (acc, m) => acc + m.failureCount,
      0,
    )
    const response = {
      success: successCount > 0,
      successCount,
      failureCount,
      fcmResponses,
    }
    return response
  }

  async receiveSMS(
    deviceId: string,
    dto: ReceivedSMSDTO,
    sdkClient?: string,
    phone: LinkHeaders = {},
    signIn = false,
    replacedKey = false,
  ): Promise<any> {
    const device = await this.deviceModel.findById(
      deviceId,
      REPLACED_INSTALL_PROJECTION,
    )

    if (!device) {
      throw new HttpException(
        {
          success: false,
          error: 'Device does not exist',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    // Old builds send a received SMS again until they get a 2xx. A replaced
    // install's SMS is kept until the install that took the device over
    // receives SMS itself; after that it is a copy, answered and dropped.
    const replacedCaller = fromReplacedInstall(
      device,
      callerInstallId(phone),
      signIn,
      replacedKey,
    )
    if (replacedCaller && dropsReceivedSms(device)) {
      return { ignored: true, reason: 'replaced-install' }
    }

    // The link page turned the device off, but a hand-made key still works, so
    // the phone keeps reporting. A 2xx stops it from sending the SMS again.
    // An SMS from before that moment is stored as usual.
    if (
      device.enabled !== true &&
      device.turnedOffBy === 'link-page' &&
      device.turnedOffAt &&
      resolveReceivedAt(dto.receivedAtInMillis, dto.receivedAt) > device.turnedOffAt
    ) {
      return { ignored: true, reason: 'device-turned-off' }
    }

    // Type checks matter: without a global ValidationPipe the body is not
    // coerced, and these fields flow into query filters.
    if (isMalformedReceivedSms(dto.sender, dto.message)) {
      console.error(`receiveSMS: Invalid received SMS data (sender: ${dto.sender}, message: ${dto.message}) (receivedAt: ${dto.receivedAt}, receivedAtInMillis: ${dto.receivedAtInMillis})`)
      throw new HttpException(
        {
          success: false,
          error: 'Invalid received SMS data',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    // A success response stops the app from retrying a message it cannot fix.
    const ignoredReason = receivedSmsIgnoreReason(dto.sender, dto.message)
    if (ignoredReason) {
      console.warn(
        `receiveSMS: ignored received SMS for device ${deviceId} (${ignoredReason})`,
      )
      return { ignored: true, reason: ignoredReason }
    }

    // The install that took the device over receives SMS now. Only its own
    // install id counts: a call without one may be the replaced install.
    if (
      !replacedCaller &&
      device.replacedInstallAt &&
      !device.replacingInstallReceivesAt &&
      callerInstallId(phone) === device.replacingInstallId
    ) {
      await this.deviceModel
        .updateOne(
          // Only for the takeover read above; a newer reconnect starts over
          {
            _id: device._id,
            replacedInstallAt: device.replacedInstallAt,
            replacingInstallId: device.replacingInstallId,
            replacingInstallReceivesAt: { $exists: false },
          },
          { $set: { replacingInstallReceivesAt: new Date() } },
          { timestamps: false },
        )
        .exec()
        .catch((error) =>
          console.error('failed to record the first received SMS', error),
        )
    }

    const { overLimit } = await this.billingService.canPerformAction(
      device.user.toString(),
      'receive_sms',
      1,
    )

    const receivedAt = resolveReceivedAt(
      dto.receivedAtInMillis,
      dto.receivedAt,
    )

    // Narrowed here, not only in isMalformedReceivedSms, so the filter below
    // provably takes strings and never a query operator object.
    const sender = typeof dto.sender === 'string' ? dto.sender : ''
    const message = typeof dto.message === 'string' ? dto.message : ''

    // Deduplication: Check for existing SMS with same device, sender, message, and receivedAt (within ±5 seconds tolerance)
    const toleranceMs = 5000 // 5 seconds
    const toleranceStart = new Date(receivedAt.getTime() - toleranceMs)
    const toleranceEnd = new Date(receivedAt.getTime() + toleranceMs)

    const existingSMS = await this.smsModel.findOne({
      device: device._id,
      type: SMSType.RECEIVED,
      sender,
      message,
      receivedAt: {
        $gte: toleranceStart,
        $lte: toleranceEnd,
      },
    })

    if (existingSMS) {
      console.log(
        `Duplicate SMS detected for device ${deviceId}, sender ${dto.sender}, returning existing record: ${existingSMS._id}`,
      )
      // The upsert is idempotent, so a retried report repairs a summary
      // write that failed the first time
      void this.conversations?.recordMessages([existingSMS])
      return existingSMS
    }

    const simUsed = resolveSimUsedReport(dto)
    const contactNumber = toContactNumber(
      sender,
      simCountryIso(device, { simUsed }),
    )
    const sms = await this.smsModel.create({
      user: device.user,
      device: device._id,
      message,
      type: SMSType.RECEIVED,
      status: 'received',
      sender,
      ...(contactNumber && { contactNumber }),
      receivedAt,
      ...lateArrivalTimestamps(receivedAt, device.createdAt),
      ...(overLimit && { overLimit: true }),
      ...(simUsed && { simUsed }),
      metadata: appVersionMetadata(device, sdkClient),
    })

    void this.conversations?.recordMessages([sms])

    this.deviceModel
      .findByIdAndUpdate(deviceId, {
        $inc: { receivedSMSCount: 1 },
      })
      .exec()
      .catch((e) => {
        console.log('Failed to update receivedSMSCount')
        console.log(e)
      })

    if (!isTooLateForWebhook(receivedAt)) {
      this.webhookService
        .deliverNotification({
          sms,
          user: device.user,
          event: WebhookEvent.MESSAGE_RECEIVED,
        })
        .catch((e) => {
          console.log(e)
        })
    }

    return sms
  }

  async getReceivedSMS(
    deviceId: string,
    page = 1,
    limit = 50,
  ): Promise<{ data: any[]; meta: any }> {
    const device = await this.deviceModel.findById(deviceId)

    if (!device) {
      throw new HttpException(
        {
          success: false,
          error: 'Device does not exist',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    // Calculate skip value for pagination
    const skip = (page - 1) * limit

    // Get total count for pagination metadata
    const total = await this.smsModel.countDocuments({
      device: device._id,
      type: SMSType.RECEIVED,
    })

    // @ts-ignore
    const data = await this.smsModel
      .find(
        {
          device: device._id,
          type: SMSType.RECEIVED,
        },
        null,
        {
          sort: { receivedAt: -1 },
          limit: limit,
          skip: skip,
        },
      )
      .populate({
        path: 'device',
        select: '_id name brand model buildId enabled',
      })
      .lean() // Use lean() to return plain JavaScript objects instead of Mongoose documents

    // Calculate pagination metadata
    const totalPages = Math.ceil(total / limit)

    return {
      meta: {
        page,
        limit,
        total,
        totalPages,
      },
      data: data.map((sms) => presentSms(sms)),
    }
  }

  async getMessages(
    deviceId: string,
    type = '',
    page = 1,
    limit = 50,
    search = '',
  ): Promise<{ data: any[]; meta: any }> {
    const device = await this.deviceModel.findById(deviceId)

    if (!device) {
      throw new HttpException(
        {
          success: false,
          error: 'Device does not exist',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    // Calculate skip value for pagination
    const skip = (page - 1) * limit

    // Build query based on type filter
    const query: any = { device: device._id }

    if (type === 'sent') {
      query.type = SMSType.SENT
    } else if (type === 'received') {
      query.type = SMSType.RECEIVED
    }

    // Free-text search across the message body and either party's number.
    // The input is escaped before it reaches RegExp: an unescaped "(" throws
    // and fails the request, and a crafted pattern is a ReDoS vector.
    const trimmedSearch = search?.trim()
    if (trimmedSearch) {
      const pattern = new RegExp(escapeRegExp(trimmedSearch), 'i')
      query.$or = [
        { message: pattern },
        { recipient: pattern },
        { sender: pattern },
      ]
    }

    // Get total count for pagination metadata
    const total = await this.smsModel.countDocuments(query)

    // @ts-ignore
    const data = await this.smsModel
      .find(query, null, {
        // Sort by the most recent timestamp (receivedAt for received, sentAt for sent)
        sort: { createdAt: -1 },
        limit: limit,
        skip: skip,
      })
      .populate({
        path: 'device',
        select: '_id name brand model buildId enabled',
      })
      .lean() // Use lean() to return plain JavaScript objects instead of Mongoose documents

    // Calculate pagination metadata
    const totalPages = Math.ceil(total / limit)

    return {
      meta: {
        page,
        limit,
        total,
        totalPages,
      },
      data: data.map((sms) => presentSms(sms)),
    }
  }

  // Account-level history. Always constrains device to the caller's live
  // devices: messages from deleted devices keep a dangling ref and must not
  // surface (a future includeDeleted widens this same $in from tombstones).
  async getMessagesForUser(
    user: User,
    filters: ParsedMessageQuery,
    page = 1,
    limit = 50,
  ): Promise<{ data: any[]; meta: any }> {
    // The contact filter reads each device's SIM countries
    const liveDevices = await this.deviceModel.find(
      { user: user._id },
      filters.contact ? '_id simInfo.sims.countryIso' : '_id',
    )
    const liveDeviceIds = liveDevices.map((d) => d._id)

    let scopedDeviceIds = liveDeviceIds
    if (filters.deviceIds?.length) {
      const liveSet = new Set(liveDeviceIds.map(String))
      const unknown = filters.deviceIds.find((id) => !liveSet.has(String(id)))
      if (unknown) {
        throw new HttpException(
          { error: `Device not found: ${unknown}` },
          HttpStatus.NOT_FOUND,
        )
      }
      scopedDeviceIds = filters.deviceIds
    }

    if (scopedDeviceIds.length === 0) {
      // Zero live devices: nothing can match, skip the sms collection
      return filters.cursor
        ? { meta: { limit, nextCursor: null, hasMore: false }, data: [] }
        : { meta: { page, limit, total: 0, totalPages: 0 }, data: [] }
    }

    const query: any = {
      user: user._id,
      device: { $in: scopedDeviceIds },
    }
    if (filters.smsBatchId) {
      // 404 on an unowned batch, matching the deviceIds contract. A legacy
      // batch without a user field falls through; the device $in above still
      // scopes what its filter can return.
      const batch = await this.smsBatchModel.findOne(
        { _id: filters.smsBatchId },
        'user',
      )
      if (!batch || (batch.user && String(batch.user) !== String(user._id))) {
        throw new HttpException(
          { error: `Batch not found: ${filters.smsBatchId}` },
          HttpStatus.NOT_FOUND,
        )
      }
      query.smsBatch = filters.smsBatchId
    }
    if (filters.direction) {
      query.type = toStoredType(filters.direction)
    }
    if (filters.status) {
      query.status = filters.status
    }
    if (filters.contact) {
      query.contactNumber = {
        $in: contactQueryValues(filters.contact, deviceCountries(liveDevices)),
      }
    }
    if (filters.search) {
      const pattern = new RegExp(escapeRegExp(filters.search), 'i')
      query.$or = [
        { message: pattern },
        { recipient: pattern },
        { sender: pattern },
      ]
    }
    if (filters.from || filters.to) {
      query.createdAt = {
        ...(filters.from && { $gte: filters.from }),
        ...(filters.to && { $lt: filters.to }),
      }
    }

    const desc = filters.order === 'desc'
    const sort: Record<string, 1 | -1> = desc
      ? { createdAt: -1, _id: -1 }
      : { createdAt: 1, _id: 1 }

    if (filters.cursor) {
      // Keyset predicate with _id tiebreaker: bulk sends insert whole batches
      // in one createdAt millisecond, so timestamp alone repeats or skips them
      const { createdAt, id } = filters.cursor
      const op = desc ? '$lt' : '$gt'
      const keyset = {
        $or: [
          { createdAt: { [op]: createdAt } },
          { createdAt, _id: { [op]: id } },
        ],
      }
      const findQuery = query.$or
        ? { $and: [query, keyset] }
        : { ...query, ...keyset }

      const data = await this.smsModel
        .find(findQuery, null, { sort, limit: limit + 1 })
        .populate({ path: 'device', select: '_id name brand model buildId enabled' })
        .lean<LeanSMS[]>()

      const hasMore = data.length > limit
      const pageData = hasMore ? data.slice(0, limit) : data
      const last = pageData[pageData.length - 1]
      return {
        meta: {
          limit,
          nextCursor:
            hasMore && last
              ? encodeCursor(new Date(last.createdAt as any), last._id as any)
              : null,
          hasMore,
        },
        data: this.decorateDirection(pageData),
      }
    }

    const skip = (page - 1) * limit
    const total = await this.smsModel.countDocuments(query)
    const data = await this.smsModel
      .find(query, null, { sort, limit, skip })
      .populate({ path: 'device', select: '_id name brand model buildId enabled' })
      .lean<LeanSMS[]>()

    // nextCursor here too, so a poller can enter keyset mode from its first
    // (cursorless) call instead of needing a separate bootstrap step
    const hasMore = skip + data.length < total
    const last = data[data.length - 1]
    return {
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        nextCursor:
          hasMore && last
            ? encodeCursor(new Date(last.createdAt as any), last._id as any)
            : null,
        hasMore,
      },
      data: this.decorateDirection(data),
    }
  }

  // API vocabulary: lowercase direction derived from the stored type field,
  // and error text from the catalog
  private decorateDirection(messages: any[]): any[] {
    return messages.map((m) => ({
      ...presentSms(m),
      direction: toDirection(m.type),
    }))
  }

  async updateSMSStatus(
    deviceId: string,
    dto: UpdateSMSStatusDTO,
    sdkClient?: string,
    // Set when the request's key is a sign-in key revoked by a takeover
    replacedKey?: { revokedAt?: Date | null },
  ): Promise<any> {

    const device = replacedKey
      ? await this.deviceModel.findById(deviceId, REPLACED_INSTALL_PROJECTION)
      : await this.deviceModel.findById(deviceId);
    
    if (!device) {
      throw new HttpException(
        {
          success: false,
          error: 'Device not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // The install that lost the device reports only messages of this device
    // handed to it before its own key was revoked. Anything it cannot be
    // shown to own is answered and left as it is.
    if (replacedKey) {
      const own =
        !!replacedKey.revokedAt &&
        typeof dto.smsId === 'string' &&
        Types.ObjectId.isValid(dto.smsId) &&
        !!(await this.smsModel.exists({
          _id: new Types.ObjectId(dto.smsId),
          device: device._id,
          dispatchedAt: { $lte: replacedKey.revokedAt },
          ...(device.replacingInstallId && {
            'metadata.handedTo': { $ne: device.replacingInstallId },
          }),
        }))
      if (!own) return { ignored: true, reason: 'replaced-install' }
    }
    
    // Only what the phone can report; anything else would be stored as a
    // status no reader knows. 400 is final for the phone, so it stops retrying.
    const normalizedStatus = String(dto.status ?? '').toLowerCase()
    if (
      normalizedStatus === 'unknown' &&
      String(dto.errorCode ?? '').trim() === SEND_INTERRUPTED_ERROR_CODE
    ) {
      return this.recordInterruptedSend(deviceId, dto)
    }
    if (!isReportedStatus(normalizedStatus)) {
      throw new HttpException(
        {
          success: false,
          error: 'Unknown status',
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    // Only a real id reaches the query; the body is not validated upstream
    const smsId =
      typeof dto.smsId === 'string' && Types.ObjectId.isValid(dto.smsId)
        ? new Types.ObjectId(dto.smsId)
        : null
    const readMessage = () =>
      this.smsModel.findById(smsId).select('+metadata').lean()

    let sms: any = smsId ? await readMessage() : null

    if (!sms) {
      throw new HttpException(
        {
          success: false,
          error: 'SMS not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }
    
    // Verify the SMS belongs to this device
    if (sms.device.toString() !== deviceId) {
      throw new HttpException(
        {
          success: false,
          error: 'SMS does not belong to this device',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const reportedAt = resolveReportedAt(
      normalizedStatus === 'sent'
        ? dto.sentAtInMillis
        : normalizedStatus === 'delivered'
          ? dto.deliveredAtInMillis
          : dto.failedAtInMillis,
    )
    const partReport = resolvePartReport(dto as unknown as Record<string, unknown>)
    // Its own write: a repeat returns below before anything is written
    await this.storePartReport(sms, device, normalizedStatus, reportedAt, partReport)

    let report: StatusReport = {
      status: normalizedStatus,
      at: reportedAt,
      code: dto.errorCode != null ? String(dto.errorCode) : undefined,
      message: typeof dto.errorMessage === 'string' ? dto.errorMessage : undefined,
      ...(partReport.partCount !== undefined && { partCount: partReport.partCount }),
    }
    const verdict =
      // Merged uploads may hide the final report, so only per-part ones count
      normalizedStatus === 'delivered' &&
      partReport.perPartUpload === true &&
      carrierVerdictEnabled(device as any)
        ? carrierVerdict(
            partReport.deliveryReport?.format,
            partReport.deliveryReport?.status,
          )
        : null
    if (verdict?.kind === 'failed') {
      // A failure like one from the phone: same trail entry and MESSAGE_FAILED
      report = {
        ...report,
        status: 'failed',
        code: verdict.code,
        message: findSmsError('device', verdict.code)?.message,
      }
    } else if (verdict?.kind === 'still_trying') {
      report = { ...report, stillTrying: true }
    }
    const rules = { multipartFailureFinal: multipartFailureFinalEnabled() }

    const telemetry: Record<string, any> = {}

    // Dotted paths so other metadata keys survive.
    for (const [key, value] of Object.entries(
      appVersionMetadata(device, sdkClient),
    )) {
      telemetry[`metadata.${key}`] = value;
    }
    
    // What the phone did before the radio: both are reported on every status
    // for the same send, so a later report just restates them
    const pushReceivedAt = resolveReportedAt(dto.pushReceivedAtInMillis)
    const sendAttemptedAt = resolveReportedAt(dto.sendAttemptedAtInMillis)
    // A reversed pair would make the on-device wait negative, so drop both
    // rather than store a leg that cannot have happened.
    const orderedTiming =
      !pushReceivedAt || !sendAttemptedAt || sendAttemptedAt >= pushReceivedAt
    if (pushReceivedAt && orderedTiming) {
      telemetry.pushReceivedAt = pushReceivedAt
    }
    if (sendAttemptedAt && orderedTiming) {
      telemetry.sendAttemptedAt = sendAttemptedAt
    }
    const reportAttempt = resolveReportAttempt(dto.reportAttempt)
    if (reportAttempt !== undefined) {
      telemetry['metadata.statusReportAttempt'] = reportAttempt
    }
    const simUsed = resolveSimUsedReport(dto)
    let unsetSimUsed = false
    if (hasNestedSimUsed(dto)) {
      // A whole SIM, so a resend on another SIM never mixes the two
      if (simUsed) telemetry.simUsed = simUsed
      else unsetSimUsed = true
    } else {
      // Older flat fields: dotted paths so a report with one part keeps the other
      for (const [key, value] of Object.entries(simUsed ?? {})) {
        telemetry[`simUsed.${key}`] = value
      }
    }
    const simSelection = resolveSimSelection(dto.simSelection)
    if (simSelection) {
      telemetry['metadata.simSelection'] = simSelection
    }

    const ok = {
      success: true,
      message: 'SMS status updated successfully',
    }

    // Written only if nothing changed the message since it was read, so two
    // reports racing each other are both judged against the real state
    const unchangedSince = (read: any) => ({
      _id: read._id,
      device: read.device,
      status: read.status ?? null,
      sentAt: read.sentAt ?? null,
      deliveredAt: read.deliveredAt ?? null,
      failedAt: read.failedAt ?? null,
    })

    for (let attempt = 0; attempt < STATUS_REPORT_TRIES; attempt++) {
      if (attempt > 0) {
        sms = await readMessage()
        if (!sms) return ok
      }

      const decision = decideStatusReport(sms, report, new Date(), rules)
      // Every outcome is a 200: old app builds retry anything else forever
      if (decision.kind === 'noop') return ok

      if (decision.kind === 'history') {
        // An older failure changes no status, so it does not count as an update
        const result = await this.smsModel.updateOne(
          { ...unchangedSince(sms), ...notRecordedYet(decision.entries, report) },
          [errorHistoryAppendStage(decision.entries)],
          { timestamps: false, updatePipeline: true },
        )
        if (result.matchedCount > 0) return ok
        continue
      }

      const set = {
        ...telemetry,
        ...decision.set,
        ...(decision.writeStatus && { status: decision.status }),
      }
      const unset = [...decision.unset, ...(unsetSimUsed ? ['simUsed'] : [])]
      const history = errorHistoryAppendStage(decision.entries)
      // Appending to the trail needs a pipeline; everything else stays plain
      const update = history
        ? [
            ...(Object.keys(set).length > 0 ? [literalSetStage(set)] : []),
            ...(unset.length > 0 ? [{ $unset: unset }] : []),
            history,
          ]
        : {
            $set: set,
            ...(unset.length > 0 && {
              $unset: Object.fromEntries(unset.map((key) => [key, ''])),
            }),
          }

      const updatedSms = await this.smsModel.findOneAndUpdate(
        unchangedSince(sms),
        update as any,
        // A time filled in on an unchanged status is not news to readers
        // that judge staleness by updatedAt; a replaced failure is
        {
          returnDocument: 'after',
          timestamps:
            decision.statusChanged || decision.writeStatus || 'failedAt' in decision.set,
          ...(history && { updatePipeline: true }),
        },
      )
      if (!updatedSms) continue

      if (decision.statusChanged) {
        // The message was checked against this device, so its own batch is
        // used rather than the id in the body
        await this.batchStatus.refresh([sms.smsBatch])

        try {
          Promise.resolve(
            this.webhookService.deliverNotification({
              sms: updatedSms,
              user: device.user,
              event: STATUS_EVENTS[decision.status],
            }),
          ).catch((error) => console.error('Failed to trigger webhook event:', error))
        } catch (error) {
          console.error('Failed to trigger webhook event:', error)
        }
      }
      return ok
    }

    // Lost every race: keep at least the failure this report carried. Without
    // a phone time a retry cannot be told apart, so nothing is written.
    const entry = statusReportEntry(report)
    if (entry && report.at) {
      await this.smsModel.updateOne(
        { _id: sms._id, ...notRecordedYet([entry], report) },
        [errorHistoryAppendStage([entry])],
        { timestamps: false, updatePipeline: true },
      )
    }
    return ok
  }

  // One raw report per part and status; never fails the status request
  private async storePartReport(
    sms: any,
    device: any,
    status: string,
    at: Date | undefined,
    input: PartReportInput,
  ): Promise<void> {
    if (
      input.partCount === undefined ||
      input.partIndex === undefined ||
      sms.type === SMSType.RECEIVED ||
      String(sms.status ?? '').toLowerCase() === 'received' ||
      !partReportsStoreEnabled()
    ) {
      return
    }
    try {
      await this.smsPartReportModel.create({
        sms: sms._id,
        device: sms.device,
        user: device.user,
        key: partReportKey(status, { ...input, partIndex: input.partIndex }),
        partIndex: input.partIndex,
        partCount: input.partCount,
        status,
        at,
        resultCode: input.resultCode,
        radioErrorCode: input.radioErrorCode,
        deliveryReport: input.deliveryReport,
        receivedAt: new Date(),
      })
    } catch (error) {
      // A duplicate key is a repeat of a stored report
      if (error?.code !== 11000) {
        console.error('Failed to store part report:', error)
      }
    }
  }

  async getStatsForUser(user: User) {
    const devices = await this.deviceModel.find({ user: user._id })
    const apiKeys = await this.authService.getUserApiKeys(user)

    const totalSentSMSCount = devices.reduce((acc, device) => {
      return acc + (device.sentSMSCount || 0)
    }, 0)

    const totalReceivedSMSCount = devices.reduce((acc, device) => {
      return acc + (device.receivedSMSCount || 0)
    }, 0)

    const totalDeviceCount = devices.length
    // Keys made for the user's own code; a phone's sign-in key or an app's key is not one
    const totalApiKeyCount = apiKeys.filter(
      (apiKey) => !SERVER_MADE_KEY_SOURCES.includes(apiKey.source),
    ).length

    return {
      totalSentSMSCount,
      totalReceivedSMSCount,
      totalDeviceCount,
      totalApiKeyCount,
    }
  }

  async getSmsPermissionStatus(user: User) {
    return loadSmsPermissionStatus(
      this.smsModel as any,
      this.deviceModel,
      user._id as Types.ObjectId,
      new Date(),
      { includeHeartbeat: true },
    )
  }

  // The phone was offered a message it had already handed to the radio, and
  // it does not know the result. It will not send the message again, so the
  // message stops being offered and stays unknown until a real report arrives.
  private async recordInterruptedSend(
    deviceId: string,
    dto: UpdateSMSStatusDTO,
  ): Promise<any> {
    const smsId =
      typeof dto.smsId === 'string' && Types.ObjectId.isValid(dto.smsId)
        ? new Types.ObjectId(dto.smsId)
        : null
    if (!smsId || !Types.ObjectId.isValid(deviceId)) {
      throw new HttpException(
        { success: false, error: 'SMS not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    const at = new Date()
    // The phone's own text, as for other phone failures; the reply shows it as deviceMessage
    const entry = errorHistoryEntry(
      {
        code: SEND_INTERRUPTED_ERROR_CODE,
        message:
          typeof dto.errorMessage === 'string' && dto.errorMessage.trim()
            ? dto.errorMessage
            : SEND_INTERRUPTED_MESSAGE,
        source: 'device',
      },
      at,
    )!
    const updated = await this.smsModel.findOneAndUpdate(
      {
        _id: smsId,
        device: new Types.ObjectId(deviceId),
        status: { $in: ['pending', 'dispatched', 'unknown'] },
        // A repeat of the same report changes nothing and adds no second entry
        errorCode: { $ne: SEND_INTERRUPTED_ERROR_CODE },
      },
      [
        literalSetStage({
          status: 'unknown',
          errorCode: SEND_INTERRUPTED_ERROR_CODE,
          errorMessage: entry.message,
          'metadata.sendInterruptedAt': at,
        }),
        {
          $set: {
            dispatchAttempts: {
              $max: [{ $ifNull: ['$dispatchAttempts', 0] }, MAX_DISPATCH_ATTEMPTS],
            },
          },
        },
        { $unset: ['metadata.claimableAt'] },
        errorHistoryAppendStage([entry]),
      ],
      { updatePipeline: true, projection: { smsBatch: 1 } },
    )
    if (updated?.smsBatch) {
      await this.batchStatus.refresh([updated.smsBatch as any])
    }
    return { success: true }
  }

  // total is the full recipient count when recipients holds only the first few
  getRecipientsPreview(
    recipients: string[],
    total = recipients.length,
  ): string {
    if (total === 0) {
      return null
    } else if (total === 1) {
      return recipients[0]
    } else if (total === 2) {
      return `${recipients[0]} and ${recipients[1]}`
    } else if (total === 3) {
      return `${recipients[0]}, ${recipients[1]}, and ${recipients[2]}`
    } else {
      return `${recipients[0]}, ${recipients[1]}, and ${total - 2} others`
    }
  }

  // Scoped to the device from the route so a message is only reachable through
  // the device that owns it. A mismatch is reported as not found.
  async getSMSById(deviceId: string, smsId: string): Promise<any> {
    const sms = Types.ObjectId.isValid(smsId)
      ? await this.smsModel.findOne({
          _id: new Types.ObjectId(smsId),
          device: new Types.ObjectId(deviceId),
        })
      : null;

    if (!sms) {
      throw new HttpException(
        {
          success: false,
          error: 'SMS not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    return presentSms(sms)
  }

  async getSmsBatchById(deviceId: string, smsBatchId: string): Promise<any> {
    const smsBatch = Types.ObjectId.isValid(smsBatchId)
      ? await this.smsBatchModel.findOne({
          _id: smsBatchId,
          device: new Types.ObjectId(deviceId),
        } as any)
      : null;

    if (!smsBatch) {
      throw new HttpException(
        {
          success: false,
          error: 'SMS batch not found',
        },
        HttpStatus.NOT_FOUND,
      );
    }

    // Find all SMS messages that belong to this batch
    const smsMessages = await this.smsModel.find({ 
      smsBatch: new Types.ObjectId(smsBatchId),
      device: smsBatch.device
    });

    // Return both the batch and its SMS messages
    return {
      batch: presentSmsBatch(smsBatch),
      messages: smsMessages.map((sms) => presentSms(sms)),
    };
  }

  // Hands the phone the messages its push may have missed. Each claim is one
  // atomic update, so two polls at once never get the same message.
  async claimPendingMessages(
    deviceId: string,
    phone: LinkHeaders = {},
    signIn = false,
    replacedKey = false,
  ): Promise<any[]> {
    const device = await this.deviceModel.findById(
      deviceId,
      REPLACED_INSTALL_PROJECTION,
    )
    if (!device) {
      throw new HttpException(
        { success: false, error: 'Device not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    // Messages go only to the install that took the device over
    if (fromReplacedInstall(device, callerInstallId(phone), signIn, replacedKey)) return []

    // Heartbeats write appVersionInfo; registration writes appVersionCode
    const versionCode =
      device.appVersionInfo?.versionCode ?? device.appVersionCode ?? 0
    if (versionCode < RECOVERY_MIN_VERSION_CODE) {
      throw new HttpException(
        { success: false, error: 'This app version cannot recover messages' },
        HttpStatus.FORBIDDEN,
      )
    }
    // The app caches the switch until its next heartbeat; turning it off must not wait for that
    if (!deviceConfigFor(device).recoveryPollEnabled) {
      throw new HttpException(
        { success: false, error: 'Message recovery is switched off' },
        HttpStatus.FORBIDDEN,
      )
    }

    // A withheld device, or one the dashboard disconnected, gets nothing this way either
    if (shouldSkipFcmSend(device.user, deviceId) || offByAccount(device)) {
      return []
    }

    // One conditional update both checks and takes the cooldown, so two
    // polls arriving together cannot both pass it
    const now = new Date()
    const admitted = await this.deviceModel.findOneAndUpdate(
      {
        _id: deviceId,
        $or: [
          { lastPendingPollAt: { $exists: false } },
          { lastPendingPollAt: { $lt: new Date(now.getTime() - POLL_COOLDOWN_MS) } },
        ],
      },
      { $set: { lastPendingPollAt: now } },
    )
    if (!admitted) {
      throw new HttpException(
        { success: false, error: 'Polled too recently' },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    return this.takeClaimableMessages(deviceId, now, CLAIM_LIMIT)
  }

  // The claim endpoint for builds that carry an install id. The reply tells
  // the app whether more is waiting and when it may ask again.
  async claimMessages(
    deviceId: string,
    input: ClaimMessagesInputDTO,
    phone: LinkHeaders = {},
    signIn = false,
    replacedKey = false,
  ) {
    const device = await this.deviceModel.findById(deviceId, {
      ...REPLACED_INSTALL_PROJECTION,
      '+ownerInstallId': 1,
      '+lastClaimId': 1,
      '+appPackage': 1,
    })
    if (!device) {
      throw new HttpException(
        { success: false, error: 'Device not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    // Messages go only to the install that took the device over
    if (fromReplacedInstall(device, callerInstallId(phone, input), signIn, replacedKey)) {
      return {
        data: [],
        more: false,
        retryAfterSeconds: claimRetryAfterSeconds(),
        config: movedConfig(
          deviceConfigFor(device, new Date(), false, phone.appPackage ?? null),
        ),
      }
    }
    const installId = cleanInstallId(input?.installId)
    if (!installId) {
      throw new HttpException(
        { success: false, error: 'installId is required' },
        HttpStatus.BAD_REQUEST,
      )
    }
    if (!deviceIsPullCapable(device)) {
      throw new HttpException(
        { success: false, error: 'This app version cannot claim messages' },
        HttpStatus.FORBIDDEN,
      )
    }
    const claimId = cleanClaimId(input?.claimId)
    const config = deviceConfigFor(
      device,
      new Date(),
      updatedByStore(phone.appPackage, undefined),
      phone.appPackage ?? null,
    )
    const skipped = shouldSkipFcmSend(device.user, deviceId)
    // The last claim got no reply, so the app asks for the same messages again
    const repeats = !!claimId && claimId === device.lastClaimId
    // The device has push again, and messages left for a claim before that
    // still wait. They are never pushed, so it may claim until it has them.
    const collecting =
      !config.pullEnabled &&
      !skipped &&
      deviceMayPoll(device) &&
      ((await this.hasMessagesLeft(device, new Date())) ||
        (repeats &&
          (await this.repeatedClaim(deviceId, new Date(), installId, claimId)).length > 0))
    if (!config.pullEnabled && !collecting) {
      throw new HttpException(
        { success: false, error: 'Message claiming is switched off' },
        HttpStatus.FORBIDDEN,
      )
    }

    const retryAfterSeconds = claimRetryAfterSeconds()
    // A device the dashboard disconnected gets nothing; dispatched rows stay as they are
    if (skipped || offByAccount(device)) {
      return { data: [], more: false, retryAfterSeconds, config }
    }
    // Messages left for a claim go to whoever asks, so only the owner may ask,
    // also after push is back while the mark says that some may still wait
    const inPollMode = deliveryMode(device) === 'poll'
    const polls = inPollMode || collecting || !!device.messagesLeftAt
    if (polls && !ownsClaims(device, installId)) {
      return {
        data: [],
        more: false,
        retryAfterSeconds,
        // With push the other install is no problem to tell about
        config: inPollMode ? refusedConfig(config) : config,
      }
    }
    const takesOwnership = polls && !device.ownerInstallId && !device.pushInstallId

    const now = new Date()
    const admitted = await this.deviceModel.findOneAndUpdate(
      {
        _id: deviceId,
        $or: [
          { lastClaimAt: { $exists: false } },
          { lastClaimAt: { $lt: new Date(now.getTime() - CLAIM_COOLDOWN_MS) } },
        ],
        // No other install became the owner since the read
        ...(polls && { ownerInstallId: device.ownerInstallId ?? null }),
      },
      {
        $set: {
          lastClaimAt: now,
          installId,
          ...(claimId && { lastClaimId: claimId }),
          ...(takesOwnership && { ownerInstallId: installId }),
        },
      },
      { timestamps: false },
    )
    if (!admitted) {
      throw new HttpException(
        {
          success: false,
          error: 'Claimed too recently',
          retryAfterSeconds: Math.ceil(CLAIM_COOLDOWN_MS / 1000),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const requested = Math.floor(Number(input?.limit))
    const limit = Number.isFinite(requested)
      ? Math.min(CLAIM_LIMIT, Math.max(1, requested))
      : CLAIM_LIMIT
    const source =
      typeof input?.source === 'string' ? input.source.trim().slice(0, 32) : undefined
    // After the cooldown check, so an earlier call with this id that still
    // runs is not answered with half of its messages
    const withLeft = !!device.messagesLeftAt
    const repeated = repeats
      ? await this.repeatedClaim(deviceId, now, installId, claimId)
      : []
    if (repeated.length > 0) {
      const more = await this.hasClaimable(deviceId, now, installId, withLeft)
      if (collecting) config.pullEnabled = more
      return { data: repeated, more, retryAfterSeconds, config }
    }
    const data = await this.takeClaimableMessages(deviceId, now, limit, {
      installId,
      claimId,
      source,
      withLeft,
      leaseMs: claimLeaseMs(
        limit,
        resolveSendDelaySeconds(device.smsSendDelaySeconds),
      ),
    })
    const more =
      data.length === limit &&
      (await this.hasClaimable(deviceId, now, installId, withLeft))
    if (data.length < limit) await this.hasMessagesLeft(device, now)
    if (collecting) config.pullEnabled = more
    if (data.length > 0) {
      console.log(
        `claim: device ${deviceId}, source ${source ?? 'none'}, limit ${limit}, returned ${data.length}, more ${more}`,
      )
    }
    return { data, more, retryAfterSeconds, config }
  }

  // The messages an earlier claim with this id gave to this install, for a
  // reply that got lost. A message the phone reported on in any way is left
  // out: the phone handled it, and could send it a second time.
  private async repeatedClaim(
    deviceId: string,
    now: Date,
    installId: string,
    claimId: string,
  ): Promise<any[]> {
    const rows: any[] = await this.smsModel
      .find(repeatedClaimFilter(deviceId, now, installId, claimId) as any, '+metadata')
      .sort({ requestedAt: 1 })
      .limit(CLAIM_LIMIT)
    return rows
      .filter((row) => !row.issueHistory?.some((entry: any) => entry.source === 'device'))
      .map(toRecoveryPayload)
  }

  private async hasClaimable(
    deviceId: string,
    now: Date,
    installId: string,
    withLeft: boolean,
  ): Promise<boolean> {
    for (const filter of installClaimFilters(deviceId, now, installId, withLeft)) {
      if (await this.smsModel.exists(filter as any)) return true
    }
    return false
  }

  // Whether messages left for a claim wait for their first hand-out. Only a
  // device with the mark is looked up, and the mark goes when none waits. A
  // mark that changed since the read stays: more messages were left meanwhile.
  private async hasMessagesLeft(
    device: { _id?: unknown; messagesLeftAt?: Date },
    now: Date,
  ): Promise<boolean> {
    if (!device?.messagesLeftAt) return false
    if (await this.smsModel.exists(leftForClaimFilter(String(device._id), now) as any)) {
      return true
    }
    if (now.getTime() - new Date(device.messagesLeftAt).getTime() > LEFT_MARK_GRACE_MS) {
      await this.quietly('clear the mark of waiting messages', () =>
        this.deviceModel.updateOne(
          { _id: device._id, messagesLeftAt: device.messagesLeftAt } as any,
          { $unset: { messagesLeftAt: 1 } },
          { timestamps: false },
        ),
      )
    }
    return false
  }

  // Each claim is one atomic update, so two calls at once never get the same
  // message. pull is set for a claim through the new endpoint.
  private async takeClaimableMessages(
    deviceId: string,
    now: Date,
    limit: number,
    pull?: {
      installId: string
      claimId?: string
      source?: string
      withLeft: boolean
      leaseMs: number
    },
  ): Promise<any[]> {
    const claimed: any[] = []
    const firstDispatches: any[] = []
    const filters: Record<string, unknown>[] = pull
      ? installClaimFilters(deviceId, now, pull.installId, pull.withLeft)
      : [pendingRecoveryFilter(deviceId, now)]
    let filter = filters[0]
    // Messages left for a claim that no install had before
    let firstHandOuts = 0
    // Bulk jobs met in this claim
    const statuses = new Map<string, Promise<string | null>>()
    const held: unknown[] = []
    const withoutHeld = () =>
      held.length === 0
        ? filters[0]
        : { ...filters[0], $nor: [{ smsBatch: { $in: held }, ...UNPUSHED }] }
    try {
      while (claimed.length < limit) {
        // The pre-claim row, so the push time this overwrites can be kept
        const sms = await this.smsModel.findOneAndUpdate(
          filter,
          {
            $set: {
              status: 'dispatched',
              dispatchedAt: now,
              'metadata.recoveredAt': now,
              ...(pull
                ? {
                    'metadata.handedTo': pull.installId,
                    'metadata.claimableAt': new Date(now.getTime() + pull.leaseMs),
                    'metadata.transport': 'pull',
                    ...(pull.source && { 'metadata.claimSource': pull.source }),
                    ...(pull.claimId && { 'metadata.claimId': pull.claimId }),
                  }
                : { 'metadata.handedTo': HANDED_BY_PUSH }),
            },
            // Only the timeout note can be on a claimable message. Without a
            // claim time the row waits 30 minutes before it is offered again.
            $unset: { errorMessage: '', ...(!pull && { 'metadata.claimableAt': '' }) },
            $inc: { dispatchAttempts: 1 },
          },
          // metadata is select: false and holds the mapped SIM for slot requests
          { returnDocument: 'before', sort: { requestedAt: 1 }, projection: '+metadata' },
        )
        if (!sms) {
          filters.shift()
          if (filters.length === 0) break
          filter = withoutHeld()
          continue
        }
        const hold = await this.heldByBulkJob(sms, statuses)
        if (hold) {
          await this.returnClaim(sms, now, hold === 'paused')
          held.push(sms.smsBatch)
          filter = withoutHeld()
          continue
        }
        claimed.push(toRecoveryPayload(sms))
        if (sms.metadata?.transport === PULL_TRANSPORT && !sms.metadata.handedTo) {
          firstHandOuts++
        }
        // After a first recovery, dispatchedAt holds a poll time, not a push time
        if (sms.dispatchedAt && !sms.metadata?.recoveredAt) {
          firstDispatches.push({
            updateOne: {
              filter: { _id: sms._id, 'metadata.firstDispatchedAt': { $exists: false } },
              update: { $set: { 'metadata.firstDispatchedAt': sms.dispatchedAt } },
            },
          })
        }
      }
    } finally {
      // Also when a later step throws: these are committed, and a repeat of the
      // claim gets them without counting
      if (firstHandOuts > 0) {
        await this.quietly('count the claimed messages', () =>
          this.countHandedOut(deviceId, firstHandOuts),
        )
      }
    }
    // Debug data only; the claims are committed, so the phone must still get them
    if (firstDispatches.length > 0) {
      try {
        await this.smsModel.bulkWrite(firstDispatches, { ordered: false })
      } catch (error) {
        console.error('failed to record the first dispatch time', error)
      }
    }
    await this.batchStatus.refresh(claimed.map((sms) => sms.smsBatchId))
    return claimed
  }

  // A pushed message counts when the push service takes it; a message that
  // was not pushed counts when the phone takes it
  private async countHandedOut(deviceId: string, count: number): Promise<void> {
    const before = await this.deviceModel.findByIdAndUpdate(
      deviceId,
      { $inc: { sentSMSCount: count } },
      { returnDocument: 'before', projection: { sentSMSCount: 1, user: 1 } },
    )
    if (before?.sentSMSCount === 0) {
      await this.usersService.markMilestone(userIdOf(before.user), 'firstSmsAt')
    }
  }

  // A bulk job row no wave pushed waits while its job is paused or ended:
  // a resume or the terminal sweep handles it. Also when the write that
  // parks it failed, and when the job cannot be read. Only a row with a bulk
  // job reads the job.
  private async heldByBulkJob(
    sms: any,
    statuses: Map<string, Promise<string | null>>,
  ): Promise<string | false> {
    const jobId = sms.metadata?.bulkJob
    if (!jobId || !this.bulkJobModel) return false
    if (sms.metadata?.pushJob || sms.metadata?.bulkWaveRun) return false
    const key = String(jobId)
    if (!statuses.has(key)) {
      const read = async () =>
        ((await this.bulkJobModel.findById(jobId, { status: 1 }).lean()) as any)
          ?.status ?? 'gone'
      statuses.set(
        key,
        read().catch((error) => {
          console.warn(
            `bulk job ${key} not read, its messages wait: ${error?.message}`,
          )
          return null
        }),
      )
    }
    const status = await statuses.get(key)
    if (status === null) return 'unread'
    return HELD_BULK_STATUSES.includes(status) && status
  }

  // Gives back a claim the phone never got, as the row was before it. A message
  // left for a claim is parked while its job is paused, as the pause does. One
  // an install had before is not: a resume queues only messages nobody had.
  private async returnClaim(sms: any, now: Date, paused = false) {
    const park =
      paused && sms.metadata?.transport === PULL_TRANSPORT && !sms.metadata.handedTo
    const fields = {
      status: sms.status,
      dispatchedAt: sms.dispatchedAt,
      errorMessage: sms.errorMessage,
      dispatchAttempts: sms.dispatchAttempts,
      'metadata.recoveredAt': sms.metadata?.recoveredAt,
      'metadata.handedTo': sms.metadata?.handedTo,
      'metadata.claimableAt': sms.metadata?.claimableAt,
      'metadata.transport': sms.metadata?.transport,
      'metadata.claimSource': sms.metadata?.claimSource,
      'metadata.claimId': sms.metadata?.claimId,
    }
    const $set: Record<string, unknown> = {}
    const $unset: Record<string, ''> = {}
    for (const [field, value] of Object.entries(fields)) {
      if (value === undefined) $unset[field] = ''
      else $set[field] = value
    }
    if (park) {
      const parked = parkLeftUpdate(now.getTime())
      for (const field of Object.keys(parked.$unset)) {
        delete $set[field]
        $unset[field] = ''
      }
      for (const field of Object.keys(parked.$set)) delete $unset[field]
      Object.assign($set, parked.$set)
    }
    const markParked = () =>
      this.bulkJobModel.updateOne(
        { _id: sms.metadata.bulkJob },
        { $set: { hasParked: true } },
      )
    try {
      // The flag first, so a resume and the stall sweep look for the row
      if (park) await markParked()
      await this.smsModel.updateOne(
        { _id: sms._id, status: 'dispatched', 'metadata.recoveredAt': now },
        { $set, $unset },
      )
      // Again: a resume may have cleared it before the row was parked
      if (park) await markParked()
    } catch (error) {
      console.error('failed to give back a paused bulk job message', error)
    }
  }

  // installId is passed for a device that claims through the new endpoint
  async countPendingMessages(
    deviceId: string,
    now = new Date(),
    installId?: string,
    withLeft = false,
  ): Promise<number> {
    const filters = installId
      ? installClaimFilters(deviceId, now, installId, withLeft)
      : [pendingRecoveryFilter(deviceId, now)]
    const counts = await Promise.all(
      filters.map((filter) => this.smsModel.countDocuments(filter as any)),
    )
    return counts.reduce((sum, count) => sum + count, 0)
  }

  async heartbeat(
    deviceId: string,
    input: HeartbeatInputDTO,
    apiKeyId?: Types.ObjectId | string,
    phone: LinkHeaders = {},
    // The request's key is a phone sign-in key
    signIn = false,
    // The request's key is a sign-in key revoked by a takeover
    replacedKey = false,
  ): Promise<HeartbeatResponseDTO> {
    const device = await this.deviceModel.findById(deviceId, {
      '+apiKey': 1,
      '+phoneId': 1,
      '+appPackage': 1,
      '+ownerInstallId': 1,
      ...APP_VERSION_HISTORY_PROJECTION,
      ...REPLACED_INSTALL_PROJECTION,
    })

    if (!device) {
      throw new HttpException(
        {
          success: false,
          error: 'Device not found',
        },
        HttpStatus.NOT_FOUND,
      )
    }

    const now = new Date()
    const caller = callerInstallId(phone, input)
    if (fromReplacedInstall(device, caller, signIn, replacedKey)) {
      return this.replacedInstallHeartbeat(device, now, phone.appPackage)
    }

    const updateData: any = {
      lastHeartbeat: now,
    }

    let fcmTokenUpdated = false

    // Update FCM token if provided and different
    if (input.fcmToken && input.fcmToken !== device.fcmToken) {
      updateData.fcmToken = input.fcmToken
      updateData.fcmTokenUpdatedAt = now
      fcmTokenUpdated = true
    }

    // Only the app sends heartbeats, so a heartbeat without a package
    // comes from a build of the original package
    if ((phone.appPackage ?? null) !== (device.appPackage ?? null)) {
      updateData.appPackage = phone.appPackage ?? null
    }

    // Update receiveSMSEnabled if provided and different
    if (
      input.receiveSMSEnabled !== undefined &&
      input.receiveSMSEnabled !== device.receiveSMSEnabled
    ) {
      updateData.receiveSMSEnabled = input.receiveSMSEnabled
    }
    // The install that took the device over turned receiving on
    if (
      input.receiveSMSEnabled === true &&
      device.replacedInstallAt &&
      !device.replacingInstallReceivesAt &&
      caller === device.replacingInstallId
    ) {
      // Only for the takeover read above; a newer reconnect starts over
      await this.deviceModel
        .updateOne(
          {
            _id: device._id,
            replacedInstallAt: device.replacedInstallAt,
            replacingInstallId: caller,
            replacingInstallReceivesAt: { $exists: false },
          },
          { $set: { replacingInstallReceivesAt: now } },
          { timestamps: false },
        )
        .exec()
        .catch((error) =>
          console.error('failed to record that receiving is on', error),
        )
    }

    // Update smsSendDelaySeconds if provided (clamp 0-3600)
    if (input.smsSendDelaySeconds !== undefined) {
      const clamped = Math.min(
        3600,
        Math.max(0, Math.floor(Number(input.smsSendDelaySeconds))),
      )
      updateData.smsSendDelaySeconds = clamped
    }

    // Update batteryInfo if provided
    if (input.batteryPercentage !== undefined || input.isCharging !== undefined) {
      if (input.batteryPercentage !== undefined) {
        updateData['batteryInfo.percentage'] = input.batteryPercentage
      }
      if (input.isCharging !== undefined) {
        updateData['batteryInfo.isCharging'] = input.isCharging
      }
      updateData['batteryInfo.lastUpdated'] = now
    }

    // Update networkInfo if provided
    if (input.networkType !== undefined) {
      updateData['networkInfo.networkType'] = input.networkType
      updateData['networkInfo.lastUpdated'] = now
    }

    // Update appVersionInfo if provided
    if (input.appVersionName !== undefined || input.appVersionCode !== undefined) {
      if (input.appVersionName !== undefined) {
        updateData['appVersionInfo.versionName'] = input.appVersionName
      }
      if (input.appVersionCode !== undefined) {
        updateData['appVersionInfo.versionCode'] = input.appVersionCode
      }
      updateData['appVersionInfo.lastUpdated'] = now
    }

    // Builds from 2.8.0 on report upgrades only here, so keep the device fields current too.
    if (input.appVersionName && device.appVersionName !== input.appVersionName) {
      updateData.appVersionName = input.appVersionName
    }
    if (input.appVersionCode && device.appVersionCode !== input.appVersionCode) {
      updateData.appVersionCode = input.appVersionCode
    }

    // The app reports an upgrade here and nowhere else, and the rollup carries
    // the oldest build on the account, which decides whether an update prompt is
    // shown. Without refreshing on a change, someone who has just updated keeps
    // being told to update until the nightly sweep. Compared against the same
    // effective version the rollup stores, so an unchanged heartbeat costs
    // nothing.
    const reportedVersion =
      input.appVersionCode ?? device.appVersionInfo?.versionCode
    const appVersionChanged =
      typeof reportedVersion === 'number' &&
      reportedVersion !==
        (device.appVersionInfo?.versionCode ?? device.appVersionCode)

    // Update OS info if provided. These change at most once per OS upgrade,
    // so skip keys already matching the stored value to keep the write a no-op.
    for (const [key, value] of Object.entries(
      normalizeOsFields(input, device.osVersionSource, device.osVersion),
    )) {
      if (device[key] !== value) updateData[key] = value
    }

    // Update deviceUptimeInfo if provided
    if (input.deviceUptimeMillis !== undefined) {
      updateData['deviceUptimeInfo.uptimeMillis'] = input.deviceUptimeMillis
      updateData['deviceUptimeInfo.lastUpdated'] = now
    }

    // Update systemInfo if timezone or locale provided
    if (input.timezone !== undefined || input.locale !== undefined) {
      if (input.timezone !== undefined) {
        updateData['systemInfo.timezone'] = input.timezone
      }
      if (input.locale !== undefined) {
        updateData['systemInfo.locale'] = input.locale
      }
      updateData['systemInfo.lastUpdated'] = now
    }

    // Update memoryInfo if provided
    if (
      input.memoryFreeBytes !== undefined ||
      input.memoryTotalBytes !== undefined ||
      input.memoryMaxBytes !== undefined
    ) {
      if (input.memoryFreeBytes !== undefined) {
        updateData['memoryInfo.freeBytes'] = input.memoryFreeBytes
      }
      if (input.memoryTotalBytes !== undefined) {
        updateData['memoryInfo.totalBytes'] = input.memoryTotalBytes
      }
      if (input.memoryMaxBytes !== undefined) {
        updateData['memoryInfo.maxBytes'] = input.memoryMaxBytes
      }
      updateData['memoryInfo.lastUpdated'] = now
    }

    // Update storageInfo if provided
    if (
      input.storageAvailableBytes !== undefined ||
      input.storageTotalBytes !== undefined
    ) {
      if (input.storageAvailableBytes !== undefined) {
        updateData['storageInfo.availableBytes'] = input.storageAvailableBytes
      }
      if (input.storageTotalBytes !== undefined) {
        updateData['storageInfo.totalBytes'] = input.storageTotalBytes
      }
      updateData['storageInfo.lastUpdated'] = now
    }

    // Update powerInfo if provided
    if (
      input.isIgnoringBatteryOptimizations !== undefined ||
      input.isDeviceIdleMode !== undefined ||
      input.isPowerSaveMode !== undefined
    ) {
      if (input.isIgnoringBatteryOptimizations !== undefined) {
        updateData['powerInfo.isIgnoringBatteryOptimizations'] =
          input.isIgnoringBatteryOptimizations
      }
      if (input.isDeviceIdleMode !== undefined) {
        updateData['powerInfo.isDeviceIdleMode'] = input.isDeviceIdleMode
      }
      if (input.isPowerSaveMode !== undefined) {
        updateData['powerInfo.isPowerSaveMode'] = input.isPowerSaveMode
      }
      updateData['powerInfo.lastUpdated'] = now
    }

    // Update appStateInfo if provided
    const appStateKeys = [
      'hasSendSmsPermission',
      'hasReceiveSmsPermission',
      'hasReadPhoneStatePermission',
      'hasPostNotificationsPermission',
      'stickyNotificationEnabled',
      'usingLegacyUi',
    ] as const
    if (appStateKeys.some((key) => input[key] !== undefined)) {
      for (const key of appStateKeys) {
        if (input[key] !== undefined) {
          updateData[`appStateInfo.${key}`] = input[key]
        }
      }
      updateData['appStateInfo.lastUpdated'] = now
    }

    // Update simInfo if provided
    if (input.simInfo !== undefined) {
      updateData.simInfo = {
        ...input.simInfo,
        lastUpdated: input.simInfo.lastUpdated || now,
      }
    }

    const installId = cleanInstallId(input.installId)
    if (installId && installId !== device.installId) {
      updateData.installId = installId
    }
    // The heartbeat names the token this install holds
    if (
      input.fcmToken &&
      installId !== (device.pushInstallId ?? '') &&
      (installId || input.fcmToken !== device.fcmToken)
    ) {
      updateData.pushInstallId = installId
    }
    // A build that does not send the flag cannot claim, also after a downgrade
    if (input.pullCapable === undefined && device.pullInfo?.pullCapable) {
      updateData['pullInfo.pullCapable'] = false
      updateData['pullInfo.lastUpdated'] = now
    }
    if (
      input.pullCapable !== undefined ||
      input.lastPushReceivedAt !== undefined ||
      input.dedupeSkipCount !== undefined
    ) {
      if (input.pullCapable !== undefined) {
        updateData['pullInfo.pullCapable'] = input.pullCapable === true
      }
      const lastPush = new Date(Number(input.lastPushReceivedAt))
      if (input.lastPushReceivedAt !== undefined && !Number.isNaN(lastPush.getTime())) {
        updateData['pullInfo.lastPushReceivedAt'] = lastPush
      }
      const skipCount = Number(input.dedupeSkipCount)
      if (Number.isFinite(skipCount) && skipCount >= 0) {
        updateData['pullInfo.dedupeSkipCount'] = Math.floor(skipCount)
      }
      updateData['pullInfo.lastUpdated'] = now
    }

    const requestInstallId = phone.installId || installId
    let dropToken =
      !!device.fcmToken && heartbeatDropsToken(input, device, requestInstallId)
    // The token names this install as the one that gets the messages, so the
    // install must stay known when the token goes
    if (dropToken && requestInstallId && device.pushInstallId === requestInstallId) {
      updateData.ownerInstallId = requestInstallId
    }
    // Another install knows nothing about the push of the one that holds the token
    if (input.fcmToken || holdsToken(device, requestInstallId)) {
      Object.assign(
        updateData,
        underPrefix('pushInfo', pushInfoReport(input, now, device.pushInfo)),
      )
      const unavailableSince = pushUnavailableSince(input, device, dropToken, now)
      if (unavailableSince !== undefined) {
        updateData['pushInfo.unavailableSince'] = unavailableSince
      }
      // A build without the push fields that reports on a device without a token
      if (!input.fcmToken && !device.fcmToken && input.pullCapable === true) {
        updateData['pushInfo.checkedAt'] = now
      }
    }

    // A list that is absent or not valid leaves the stored one alone
    const closedNoticeIds = cleanClosedNoticeIds(input.closedNoticeIds)
    if (closedNoticeIds) updateData.closedNoticeIds = closedNoticeIds

    Object.assign(updateData, apiKeyUsageUpdate(device, apiKeyId))

    // After a dashboard disconnect, the rules of updateDevice: another
    // install, or the revoked sign-in key, cannot make itself the device's
    // push address, install or key. The other fields still update.
    let pushToken = input.fcmToken
    const dropPushOwner = () => {
      for (const field of PUSH_OWNER_FIELDS) delete updateData[field]
      pushToken = undefined
      dropToken = false
      fcmTokenUpdated = false
    }
    const otherInstall =
      !signIn &&
      turnedOffByAccount(device) &&
      !!device.turnedOffInstallId &&
      requestInstallId !== device.turnedOffInstallId
    const revokedKey =
      signIn && !!device.turnedOffKeyId && String(device.turnedOffKeyId) === String(apiKeyId)
    // The device lives without push and belongs to another install, so a token
    // of this one must not take the messages away. A reconnect still does.
    // On a server without push that is every device, also one with a token. An
    // app that names the stored token holds it: older builds connect without an
    // install id, so only their next heartbeat tells which install it is.
    const notOwner = device.fcmToken
      ? pushIsOff() &&
        input.fcmToken !== device.fcmToken &&
        !ownsClaims(device, requestInstallId)
      : !!device.ownerInstallId && device.ownerInstallId !== requestInstallId
    if (otherInstall || revokedKey || notOwner) dropPushOwner()
    // Its build is not the owner's: an old one would stop the owner's claims
    if (notOwner) {
      for (const field of APP_VERSION_FIELDS) delete updateData[field]
    }

    const versionChange: AppVersionHistoryChange = notOwner
      ? { kind: 'none', seen: false }
      : appVersionHistoryChange(
          device,
          {
            versionCode: input.appVersionCode,
            versionName: input.appVersionName,
            ...cleanAppInstallReport(input, now),
            useStoredVersion: true,
            appPackage: phone.appPackage ?? null,
          },
          now,
        )
    if (await this.recordAppVersionHistory(versionChange)) {
      updateData.appVersionLastSeenAt = now
    }

    // The device is back: the same write closes its offline episode, so the
    // offline check cannot open one in between
    const update = () => {
      const next = this.withFlapCount(
        this.tokenUpdate(device, pushToken, updateData, dropToken),
        versionChange,
      )
      next.$unset = { ...(next.$unset as object), offlineAlert: 1 }
      return next
    }
    // A dashboard disconnect between the read and the write: the filter
    // holds the same rules, and on no match the write runs again without
    // those fields
    const ownerGuard: Record<string, unknown> | undefined = signIn
      ? apiKeyId
        ? { turnedOffKeyId: { $ne: new Types.ObjectId(String(apiKeyId)) } }
        : undefined
      : {
          $or: [
            { turnedOffBy: { $nin: [...TURNED_OFF_BY] } },
            { turnedOffInstallId: { $exists: false } },
            ...(requestInstallId ? [{ turnedOffInstallId: requestInstallId }] : []),
          ],
        }
    // Without push the token and the install ids say who may claim, so they
    // must not mix with those another install stored after the read above
    const readOwner = pushIsOff() &&
      ('fcmToken' in updateData || 'pushInstallId' in updateData) && {
        fcmToken: device.fcmToken ?? null,
        pushInstallId: device.pushInstallId ?? null,
        ownerInstallId: device.ownerInstallId ?? null,
      }
    const guarded =
      dropToken ||
      !!readOwner ||
      (!!ownerGuard &&
        // The pull fields come with every heartbeat of a claiming build. Alone
        // they give a disconnected device nothing, so they need no guard.
        PUSH_OWNER_FIELDS.some(
          (field) => !field.startsWith('pullInfo.') && field in updateData,
        ))
    let written = guarded
      ? await this.deviceModel.findOneAndUpdate(
          {
            _id: deviceId,
            ...ownerGuard,
            ...readOwner,
            // Never a token that a registration stored meanwhile
            ...(dropToken && { fcmToken: device.fcmToken }),
          } as Record<string, unknown>,
          update(),
        )
      : await this.deviceModel.findByIdAndUpdate(deviceId, update())
    let owner = device
    if (guarded && !written) {
      dropPushOwner()
      // Without push, another install may own the device now. As for notOwner
      // above, the build of this one is then not the owner's.
      if (pushIsOff()) {
        owner = await this.deviceModel.findById(deviceId, { '+ownerInstallId': 1 })
        if (!ownsClaims(owner, requestInstallId)) {
          for (const field of APP_VERSION_FIELDS) delete updateData[field]
        }
      }
      written = await this.deviceModel.findByIdAndUpdate(deviceId, update())
    }

    if (appVersionChanged) {
      this.userRollup.refreshQuietly(device.user as any)
    }

    // The write returns the device before it: an episode there just closed.
    // Never throws.
    if (written?.offlineAlert) {
      this.deviceAlerts?.episodeClosed(written as any, now)
    }

    // The first phone id a device hears stays until a sign-in connect replaces it
    const phoneIds = storedPhoneId(phone)
    if (phoneIds && !device.phoneId) {
      await this.deviceModel.updateOne(
        { _id: device._id, phoneId: { $exists: false } },
        { $set: { ...phoneIds, phoneIdSource: 'heartbeat' } },
        { timestamps: false },
      )
    }

    // Fetch updated device to get current name
    const updatedDevice = await this.deviceModel.findById(deviceId, '+appPackage')
    const ownConfig = deviceConfigFor(
      updatedDevice,
      now,
      updatedByStore(
        phone.appPackage,
        cleanAppInstallReport(input, now).installerPackage,
      ),
      phone.appPackage ?? null,
    )
    // Without push only the owner is told to ask often, and what waits for it
    const owns = ownsClaims(owner, installId)
    const notServed = !owns && deliveryMode(updatedDevice) === 'poll'
    const config = notServed ? refusedConfig(ownConfig) : ownConfig
    const skipped = shouldSkipFcmSend(device.user, deviceId)
    // Push is back, and messages left for a claim before that still wait: the
    // app keeps asking until it has them
    if (
      installId &&
      owns &&
      !config.pullEnabled &&
      !skipped &&
      deviceMayPoll(updatedDevice) &&
      (await this.hasMessagesLeft(updatedDevice, now))
    ) {
      config.pullEnabled = true
    }

    return {
      success: true,
      fcmTokenUpdated,
      lastHeartbeat: now,
      name: updatedDevice?.name,
      pendingCount: skipped || notServed
        ? 0
        : await this.countPendingMessages(
            deviceId,
            now,
            // Counted for the install that asks, through the endpoint it uses
            installId &&
              deviceIsPullCapable(updatedDevice) &&
              config.pullEnabled
              ? installId
              : undefined,
            !!updatedDevice?.messagesLeftAt,
          ),
      config,
    }
  }
  /**
   * The answer to a heartbeat of a replaced install: the moved notice, and
   * nothing to send. Only the time and the app of the call are stored; the
   * device keeps the facts of the install that took it over.
   */
  private async replacedInstallHeartbeat(
    device: { _id?: unknown; name?: string } & Parameters<
      typeof deviceConfigFor
    >[0],
    now: Date,
    appPackage?: string,
  ): Promise<HeartbeatResponseDTO> {
    await this.deviceModel.updateOne(
      { _id: device._id },
      {
        $set: {
          replacedInstallLastSeenAt: now,
          // Of the same call as the time; null for builds that send no package
          replacedInstallPackage: appPackage ?? null,
        },
      },
      { timestamps: false },
    )
    return {
      success: true,
      fcmTokenUpdated: false,
      lastHeartbeat: now,
      name: device.name,
      pendingCount: 0,
      config: movedConfig(deviceConfigFor(device, now, false, appPackage ?? null)),
    }
  }

  /**
   * The first successful update of a device with its phone sign-in key ends
   * the sign-in: the phone's id moves to this device, and the device's other
   * sign-in keys stop working. Runs while the request is still delivered, so
   * a repeat is harmless; never fails the update itself.
   */
  async completeSignInConnect(
    deviceId: string,
    apiKey: { _id: Types.ObjectId; linkedDevice?: unknown; deviceLink?: Types.ObjectId },
    phone: LinkHeaders,
  ): Promise<void> {
    if (!apiKey?.deviceLink || !sameId(apiKey.linkedDevice, deviceId)) return
    try {
      const link = await this.deviceLinkModel
        .findOne(
          { _id: apiKey.deviceLink, status: 'delivered' },
          'deviceId user phoneId action makeDefault',
        )
        .lean()
      if (!link || !sameId(link.deviceId, deviceId)) return
      const id = new Types.ObjectId(String(deviceId))
      const takeover = link.action === 'reconnect' && !!phone.installId
      // The phone the device named before this connect, read before it is overwritten
      const before = takeover
        ? await this.deviceModel.findById(id, '+phoneId +phoneSigner').lean()
        : null
      // Older sign-in keys of the device go. A newer one is a later connect,
      // which wins; then this key is revoked and this connect stops here.
      const revokedAt = new Date()
      await this.authService.revokeOtherSignInKeys(id, apiKey._id, revokedAt)
      if (!(await this.authService.isKeyLive(apiKey._id))) return
      // Only the phone that started the request may leave its id here
      const phoneIds = storedPhoneId(phone)
      if (phoneIds && link.phoneId && phoneIds.phoneId === link.phoneId) {
        // Only while the device still names this key: the update of a newer
        // connect records its own key first, so a late older one cannot
        // overwrite the newer phone's identity
        const stored = await this.deviceModel.updateOne(
          { _id: id, apiKey: apiKey._id },
          { $set: { ...phoneIds, phoneIdSource: 'sign-in' } },
          { timestamps: false },
        )
        if ((stored?.matchedCount ?? 0) === 0) return
        await this.deviceModel.updateMany(
          { user: link.user, _id: { $ne: id }, phoneId: phoneIds.phoneId },
          { $unset: { phoneId: 1, phoneSigner: 1, phoneIdSource: 1 } },
          { timestamps: false },
        )
      }
      // A reconnect gives the device to this install. Any other install
      // of the app is served as replaced from now on. Written before the
      // request completes, so a failed write is repeated by the next update.
      if (link.action === 'reconnect' && phone.installId) {
        const taken = await this.deviceModel.updateOne(
          {
            _id: id,
            apiKey: apiKey._id,
            replacingInstallId: { $ne: phone.installId },
          },
          {
            $set: {
              replacedInstallAt: new Date(),
              replacingInstallId: phone.installId,
            },
            $unset: {
              replacingInstallReceivesAt: 1,
              replacedInstallLastSeenAt: 1,
              replacedInstallPackage: 1,
            },
          },
          { timestamps: false },
        )
        // No match: a repeat of this takeover, or the device names another
        // key now. Then the request stays open for the next update.
        if ((taken?.matchedCount ?? 0) === 0) {
          const current = await this.deviceModel
            .findById(id, '+replacingInstallId')
            .lean()
          if (current?.replacingInstallId !== phone.installId) return
        } else {
          await this.quietly('mark the keys of replaced installs', () =>
            this.markReplacedKeys(id, revokedAt, phone, before),
          )
        }
      }
      const completed = await this.deviceLinkModel.updateOne(
        { _id: apiKey.deviceLink, status: 'delivered' },
        { $set: { status: 'completed', completedAt: new Date() } },
      )
      // A key of this request that was never handed out must not stay live
      if (completed.matchedCount > 0) {
        await this.authService.revokeAllOtherLinkKeys(apiKey.deviceLink, apiKey._id)
        // Asked for at approval. Set once, now that the phone has reported in;
        // a first device is the default already.
        if (link.makeDefault) {
          const others = await this.deviceModel.countDocuments({ user: link.user, _id: { $ne: id } })
          if (others > 0) await makeDefaultDevice(this.deviceModel, { _id: id, user: link.user })
        }
      }
    } catch (error) {
      console.error('failed to complete a phone sign-in', error)
    }
  }

  /**
   * After a takeover by another install on the same phone, the keys this
   * connect revoked go on serving their installs as replaced ones: only keys
   * whose own sign-in came from another install id. The same phone means the
   * same phone id and signer as the device held before. Without both, or for
   * another phone, the keys stay plainly revoked.
   */
  private async markReplacedKeys(
    deviceId: Types.ObjectId,
    revokedAt: Date,
    phone: LinkHeaders,
    before: { phoneId?: string; phoneSigner?: string } | null,
  ): Promise<void> {
    const current = storedPhoneId(phone)
    if (!current || !before?.phoneId || !before.phoneSigner) return
    if (current.phoneId !== before.phoneId || current.phoneSigner !== before.phoneSigner) return
    const revoked = await this.authService.signInKeysRevokedAt(deviceId, revokedAt)
    const linkIds = revoked.map((key) => key.deviceLink).filter(Boolean)
    if (linkIds.length === 0) return
    const links =
      (await this.deviceLinkModel.find({ _id: { $in: linkIds } }, 'installId').lean()) ?? []
    const otherInstall = new Set(
      links
        .filter((link) => link.installId && link.installId !== phone.installId)
        .map((link) => String(link._id)),
    )
    await this.authService.markReplacedSignInKeys(
      revoked.filter((key) => otherInstall.has(String(key.deviceLink))).map((key) => key._id),
      revokedAt,
    )
  }

  /**
   * Counts an app call for a device that comes from another install than the
   * one that connected it last, or from one with no install id. Recorded
   * only; such calls are served as before.
   */
  recordOtherInstallCall(
    device: { _id?: unknown; ownerInstallId?: string } | null,
    request: { method?: string; route?: { path?: unknown }; apiKey?: unknown },
    phone: LinkHeaders,
  ): void {
    if (!device?.ownerInstallId || !request?.apiKey) return
    if (phone.installId === device.ownerInstallId) return
    const pattern = typeof request.route?.path === 'string' ? request.route.path : ''
    const route = `${String(request.method ?? '').toUpperCase()} ${pattern.replace(/^\/api\/v\d+/i, '')}`
    if (!APP_DEVICE_ROUTES.has(route)) return
    this.deviceModel
      .updateOne(
        { _id: device._id },
        { $inc: { 'otherInstallCalls.count': 1 }, $set: { 'otherInstallCalls.lastAt': new Date() } },
        { timestamps: false },
      )
      .exec()
      .catch((error) => console.error('failed to count a call from another install', error))
  }

  /**
   * The app tells the server it disconnects. A call from an install other
   * than the owner changes nothing on the device. A sign-in key is revoked
   * in both cases; a hand-made key never is.
   */
  async disconnectDevice(
    deviceId: string,
    apiKey: { _id?: Types.ObjectId; source?: string } | undefined,
    phone: LinkHeaders,
    // A sign-in key revoked by a takeover: the app clears itself, the device stays
    replacedKey = false,
  ): Promise<{ disconnected: true }> {
    const device = await this.deviceModel.findById(deviceId, '+ownerInstallId').lean()
    if (!device) {
      throw new HttpException({ error: 'Device not found' }, HttpStatus.NOT_FOUND)
    }
    // The old app clears itself; its key stops serving, the device stays
    if (replacedKey) {
      if (apiKey?._id) await this.authService.clearReplacedMark(apiKey._id)
      return { disconnected: true }
    }
    const otherInstall = !!device.ownerInstallId && phone.installId !== device.ownerInstallId
    // Only while the owner is still the one read above: an update from
    // another install may have taken the device over meanwhile
    const disconnected =
      !otherInstall &&
      (await this.turnOffDevice(device, { ownerInstallId: device.ownerInstallId ?? null }))
    if (apiKey?._id && apiKey.source === DEVICE_LINK_KEY_SOURCE) {
      await this.authService.revokeApiKeyIfLive(apiKey._id)
      // The phone left the device, so its id no longer proves the phone. A
      // newer sign-in that completed meanwhile names its own key and keeps it.
      if (disconnected) await this.authService.lowerPhoneIdSource(device._id, apiKey._id)
    }
    return { disconnected: true }
  }

  /**
   * The account revoked a phone sign-in key, as the dashboard's Disconnect
   * phone does. The device of that key is turned off as by the app's own
   * disconnect, and keeps a record of why. Nothing changes on the device when
   * the key was not live, the device is off already, or another live key is
   * tied to the device or was used by it last.
   */
  async disconnectRevokedSignInKey(apiKey: {
    _id: Types.ObjectId
    user?: unknown
    source?: string
    linkedDevice?: unknown
  }): Promise<void> {
    if (apiKey?.source !== DEVICE_LINK_KEY_SOURCE || !apiKey.linkedDevice || !apiKey.user) return
    if (!Types.ObjectId.isValid(String(apiKey.linkedDevice))) return
    const device = await this.deviceModel
      .findOne(
        { _id: new Types.ObjectId(String(apiKey.linkedDevice)), user: apiKey.user },
        '+apiKey +ownerInstallId',
      )
      .lean()
    if (!device || device.enabled !== true) return
    const usedKey = device.apiKey ? String(device.apiKey) : null
    if (usedKey && usedKey !== String(apiKey._id) && (await this.authService.isKeyLive(device.apiKey))) {
      return
    }
    if (await this.authService.hasOtherLiveSignInKey(device._id, apiKey._id)) return
    const installId = device.ownerInstallId || device.pushInstallId
    // Only while the device is still on and names the key read above
    await this.turnOffDevice(
      device,
      { enabled: true, apiKey: device.apiKey ?? null },
      {
        turnedOffBy: 'dashboard-disconnect',
        turnedOffAt: new Date(),
        turnedOffKeyId: new Types.ObjectId(String(apiKey._id)),
        ...(installId && { turnedOffInstallId: installId }),
      },
    )
  }

  /**
   * The link page makes room for another phone: turns these devices of the
   * account off, as a dashboard disconnect does, and answers their names.
   * Safe to repeat. A stopped earlier run left its record, made after
   * `since`, and is finished here. A device that is gone, or off for another
   * reason, is left alone.
   */
  async turnOffForLinkPage(
    userId: Types.ObjectId,
    deviceIds: Types.ObjectId[],
    since: Date,
  ): Promise<string[]> {
    const names: string[] = []
    for (const id of deviceIds) {
      const device = await this.deviceModel
        .findOne({ _id: id, user: userId }, '+apiKey +ownerInstallId')
        .lean()
      if (!device) continue
      const unfinished =
        device.enabled !== true && device.turnedOffBy === 'link-page' && device.turnedOffAt >= since
      if (device.enabled !== true && !unfinished) continue

      const lastKeyIsSignIn =
        !!device.apiKey &&
        (await this.authService.findSignInKeyIds(userId, [device.apiKey as Types.ObjectId])).size > 0
      const installId = device.ownerInstallId || device.pushInstallId
      // Keys first, so no moment exists where the device is off and its
      // sign-in key still works. An unfinished run did this before its record,
      // and a key made since belongs to a newer connect.
      if (!unfinished) await this.authService.revokeSignInKeysOfDevice(device._id)
      const turnedOff = await this.turnOffDevice(
        device,
        unfinished
          ? { user: userId, turnedOffBy: 'link-page', turnedOffAt: device.turnedOffAt }
          : { user: userId, enabled: true },
        unfinished
          ? { turnedOffBy: 'link-page', turnedOffAt: device.turnedOffAt }
          : {
              turnedOffBy: 'link-page',
              turnedOffAt: new Date(),
              ...(lastKeyIsSignIn && {
                turnedOffKeyId: new Types.ObjectId(String(device.apiKey)),
              }),
              ...(installId && { turnedOffInstallId: installId }),
            },
      )
      if (!turnedOff) continue
      // Not when a newer sign-in names its own key meanwhile
      await this.authService.lowerPhoneIdSource(
        device._id,
        device.apiKey as Types.ObjectId | undefined,
      )
      names.push(device.name || `${device.brand ?? ''} ${device.model ?? ''}`.trim())
    }
    return names
  }

  /**
   * Turns a device off as a disconnect does: it loses its push address, no
   * message is planned for it, and its waiting messages fail. Writes only
   * while `filter` still matches. `record` says why it is off; without one
   * an older record is cleared. Answers whether the device was turned off.
   */
  private async turnOffDevice(
    device: { _id?: Types.ObjectId; user?: unknown },
    filter: Record<string, unknown>,
    record?: Pick<
      Device,
      'turnedOffBy' | 'turnedOffAt' | 'turnedOffKeyId' | 'turnedOffInstallId'
    >,
  ): Promise<boolean> {
    // Messages queued after this moment, for example after a quick
    // reconnect, are not failed here
    const cutoff = new Date()
    const written = await this.deviceModel.updateOne(
      { ...filter, _id: device._id },
      {
        $set: { enabled: false, ...record },
        // No message is planned for the device any more, so its backlog is released too
        $unset: {
          fcmToken: 1,
          pushInstallId: 1,
          ownerInstallId: 1,
          dispatchBusyUntil: 1,
          dispatchPriorityBusyUntil: 1,
          offlineAlert: 1,
          // The app says both again when it connects; until then it cannot claim
          'pullInfo.pullCapable': 1,
          pushInfo: 1,
          ...(!record && DISCONNECT_RECORD_UNSET),
        },
      },
    )
    if ((written?.matchedCount ?? 0) === 0) return false
    // The batches whose waiting messages fail here, read before they change
    const queued = { device: device._id, createdAt: { $lte: cutoff } }
    const batchIds = await this.smsModel.distinct('smsBatch', { ...queued, status: 'pending' })
    // Without this they would wait for a device that no longer asks
    await this.failUnsentMessages(queued, 'Device disconnected')
    if (batchIds.length > 0) await this.batchStatus.refresh(batchIds)
    this.userRollup.refreshQuietly(device.user as any)
    return true
  }
}
