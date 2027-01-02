import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'
import type { AppVersionHistoryEntry } from '../app-version-history'
import { deliveryMode } from '../delivery-mode'
import { INSTALL_SOURCES, InstallSource } from '../install-source'
import { addSimToDevice } from '../sim'

export type DeviceDocument = Device & Document

export const PHONE_ID_SOURCES = ['sign-in', 'heartbeat'] as const
export type PhoneIdSource = (typeof PHONE_ID_SOURCES)[number]

// Why a device is off, when the account turned it off outside the app.
// link-page: turned off to make room for another phone. Unlike a dashboard
// disconnect, the phone never turns itself on again.
export const TURNED_OFF_BY = ['dashboard-disconnect', 'link-page'] as const
export type TurnedOffBy = (typeof TURNED_OFF_BY)[number]

/** The account turned the device off outside the app, for either reason. */
export function turnedOffByAccount(device: { turnedOffBy?: string }): boolean {
  return (TURNED_OFF_BY as readonly string[]).includes(device.turnedOffBy ?? '')
}

/** Default delay between SMS sends (seconds). 5s helps avoid carrier/device throttling. */
export const DEFAULT_SMS_SEND_DELAY_SECONDS = 5

@Schema({ timestamps: true })
export class Device {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name })
  user: User | Types.ObjectId

  @Prop({ type: Boolean, default: false })
  enabled: boolean

  // Set while the device is off because the account turned it off in the
  // dashboard or on the link page. Turning it on clears these four fields.
  @Prop({ type: String, enum: TURNED_OFF_BY })
  turnedOffBy?: TurnedOffBy

  @Prop({ type: Date })
  turnedOffAt?: Date

  // The install that owned the device then; only it turns the device on again
  @Prop({ type: String })
  turnedOffInstallId?: string

  // The sign-in key whose revoke turned the device off; its late calls change nothing
  @Prop({ type: SchemaTypes.ObjectId })
  turnedOffKeyId?: Types.ObjectId

  @Prop({ type: Boolean, default: false })
  isDefault: boolean

  @Prop({ type: String })
  fcmToken: string

  @Prop({ type: Date })
  fcmTokenUpdatedAt?: Date

  @Prop({ type: Date })
  fcmTokenInvalidatedAt?: Date

  @Prop({ type: String })
  fcmTokenInvalidReason?: string

  @Prop({ type: String })
  brand: string

  @Prop({ type: String })
  manufacturer: string

  @Prop({ type: String })
  model: string

  @Prop({ type: String, required: false })
  name?: string

  @Prop({ type: String })
  serial: string

  @Prop({ type: String })
  buildId: string

  @Prop({ type: String })
  os: string

  @Prop({ type: String })
  osVersion: string

  @Prop({ type: Number })
  osApiLevel: number

  // How osVersion was arrived at: reported and fingerprint are measured,
  // buildId is inferred from the build's leading letter.
  @Prop({ type: String, enum: ['reported', 'fingerprint', 'buildId'] })
  osVersionSource: string

  // Raw Build.VERSION.BASE_OS string, kept for per-OEM detail.
  @Prop({ type: String })
  osBuildFingerprint: string

  @Prop({ type: String })
  appVersionName: string

  @Prop({ type: Number })
  appVersionCode: number

  @Prop({ type: Number, default: 0 })
  sentSMSCount: number

  @Prop({ type: Number, default: 0 })
  receivedSMSCount: number

  @Prop({ type: Boolean, default: true })
  heartbeatEnabled: boolean

  @Prop({ type: Number, default: 30 })
  heartbeatIntervalMinutes: number

  @Prop({ type: Boolean, default: false })
  receiveSMSEnabled: boolean

  @Prop({ type: Number, default: DEFAULT_SMS_SEND_DELAY_SECONDS })
  smsSendDelaySeconds: number

  @Prop({ type: Date })
  lastHeartbeat: Date

  @Prop({
    type: {
      percentage: Number,
      isCharging: Boolean,
      lastUpdated: Date,
    },
  })
  batteryInfo: {
    percentage?: number
    isCharging?: boolean
    lastUpdated?: Date
  }

  @Prop({
    type: {
      networkType: String,
      lastUpdated: Date,
    },
  })
  networkInfo: {
    networkType?: 'wifi' | 'cellular' | 'none'
    lastUpdated?: Date
  }

  @Prop({
    type: {
      versionName: String,
      versionCode: Number,
      lastUpdated: Date,
    },
  })
  appVersionInfo: {
    versionName?: string
    versionCode?: number
    lastUpdated?: Date
  }

  @Prop({
    type: {
      uptimeMillis: Number,
      lastUpdated: Date,
    },
  })
  deviceUptimeInfo: {
    uptimeMillis?: number
    lastUpdated?: Date
  }

  @Prop({
    type: {
      freeBytes: Number,
      totalBytes: Number,
      maxBytes: Number,
      lastUpdated: Date,
    },
  })
  memoryInfo: {
    freeBytes?: number
    totalBytes?: number
    maxBytes?: number
    lastUpdated?: Date
  }

  @Prop({
    type: {
      availableBytes: Number,
      totalBytes: Number,
      lastUpdated: Date,
    },
  })
  storageInfo: {
    availableBytes?: number
    totalBytes?: number
    lastUpdated?: Date
  }

  @Prop({
    type: {
      timezone: String,
      locale: String,
      lastUpdated: Date,
    },
  })
  systemInfo: {
    timezone?: string
    locale?: string
    lastUpdated?: Date
  }

  @Prop({
    type: {
      lastUpdated: Date,
      sims: [
        {
          subscriptionId: Number,
          iccId: String,
          cardId: Number,
          carrierName: String,
          displayName: String,
          simSlotIndex: Number,
          mcc: String,
          mnc: String,
          countryIso: String,
          subscriptionType: String,
          serviceState: String,
          simState: String,
          isRoaming: Boolean,
          signalLevel: Number,
        },
      ],
    },
  })
  simInfo: {
    lastUpdated?: Date
    sims?: Array<{
      subscriptionId: number
      iccId?: string
      cardId?: number
      carrierName?: string
      displayName?: string
      simSlotIndex?: number
      mcc?: string
      mnc?: string
      countryIso?: string
      subscriptionType?: string
      serviceState?: string
      simState?: string
      isRoaming?: boolean
      signalLevel?: number
    }>
  }

  // Typed by the account owner as a label. Kept apart from simInfo, which
  // every heartbeat replaces, and keyed by slot so it survives SIM id changes.
  @Prop({
    type: [{ slotIndex: Number, phoneNumber: String, _id: false }],
    default: undefined,
  })
  simNumbers?: Array<{ slotIndex: number; phoneNumber: string }>

  // What the OS is doing to the app in the background. A device can be online
  // and healthy here and still not send, which is the case this makes visible.
  @Prop({
    type: {
      isIgnoringBatteryOptimizations: Boolean,
      isDeviceIdleMode: Boolean,
      isPowerSaveMode: Boolean,
      lastUpdated: Date,
    },
  })
  powerInfo: {
    isIgnoringBatteryOptimizations?: boolean
    isDeviceIdleMode?: boolean
    isPowerSaveMode?: boolean
    lastUpdated?: Date
  }

  // Permissions and settings inside the app, reported on every heartbeat.
  @Prop({
    type: {
      hasSendSmsPermission: Boolean,
      hasReceiveSmsPermission: Boolean,
      hasReadPhoneStatePermission: Boolean,
      hasPostNotificationsPermission: Boolean,
      stickyNotificationEnabled: Boolean,
      usingLegacyUi: Boolean,
      lastUpdated: Date,
    },
  })
  appStateInfo: {
    hasSendSmsPermission?: boolean
    hasReceiveSmsPermission?: boolean
    hasReadPhoneStatePermission?: boolean
    hasPostNotificationsPermission?: boolean
    stickyNotificationEnabled?: boolean
    usingLegacyUi?: boolean
    lastUpdated?: Date
  }

  // Per-device overrides of the settings returned on the heartbeat reply.
  @Prop({ type: SchemaTypes.Mixed })
  configOverrides?: Record<string, unknown>

  // Owner switch for offline alerts; absent means on
  @Prop({ type: Boolean })
  offlineAlertsEnabled?: boolean

  // Owner's minutes without a heartbeat before an alert; absent means the
  // server setting
  @Prop({ type: Number })
  offlineAlertAfterMinutes?: number

  // The open offline episode: set by the offline check, cleared by the next
  // heartbeat. channels lists the channels that were sent; none when the
  // episode was not announced (repeat window, plan, switch off).
  @Prop({
    type: {
      since: Date,
      notifiedAt: Date,
      channels: [String],
      skipped: String,
      retryAt: Date,
      retryChannels: [String],
      _id: false,
    },
    default: undefined,
  })
  offlineAlert?: {
    since: Date
    notifiedAt?: Date
    channels?: string[]
    skipped?: string
    // A 'repeat' episode alerts once this time is past; an alert whose
    // retryChannels failed sends on them once more
    retryAt?: Date
    retryChannels?: string[]
  }

  // Last time an offline alert went out; kept after the episode ends, for the repeat window
  @Prop({ type: Date })
  offlineAlertNotifiedAt?: Date

  // Last time the app asked for messages its push may have missed
  @Prop({ type: Date })
  lastPendingPollAt?: Date

  // Random id the app makes once per install, as last reported
  @Prop({ type: String })
  installId?: string

  // The install that reported the current push token, when it sent an id
  @Prop({ type: String })
  pushInstallId?: string

  @Prop({
    type: {
      pullCapable: Boolean,
      lastPushReceivedAt: Date,
      dedupeSkipCount: Number,
      lastUpdated: Date,
    },
  })
  pullInfo?: {
    pullCapable?: boolean
    lastPushReceivedAt?: Date
    dedupeSkipCount?: number
    lastUpdated?: Date
  }

  // What the app last reported about push on the phone, as raw values
  @Prop({
    type: {
      playServicesStatus: Number,
      tokenError: String,
      checkedAt: Date,
      unavailableSince: Date,
    },
  })
  pushInfo?: {
    // Android's own code: 0 works, 1 missing, 2 update needed, 3 turned off,
    // 9 not genuine, 18 updating
    playServicesStatus?: number | null
    tokenError?: string | null
    checkedAt?: Date
    // Start of the reports in a row that the app got no token, while the
    // stored token stays
    unavailableSince?: Date | null
  }

  // Last time the app claimed messages through the claim endpoint
  @Prop({ type: Date })
  lastClaimAt?: Date

  // Id of the last claim that named one, so a repeat is recognised without
  // looking at the messages
  @Prop({ type: String, select: false })
  lastClaimId?: string

  // Last time messages were left for a claim. Without it, none waits.
  @Prop({ type: Date })
  messagesLeftAt?: Date

  // Projected time the device finishes every message already planned for it
  @Prop({ type: Date, select: false })
  dispatchBusyUntil?: Date

  // The same projection for single-recipient requests that skipped the line
  @Prop({ type: Date, select: false })
  dispatchPriorityBusyUntil?: Date

  // API key the app last sent a heartbeat or registration with
  @Prop({ type: SchemaTypes.ObjectId, ref: 'ApiKey', select: false })
  apiKey?: Types.ObjectId

  // How the current app version was installed, decided from installerPackage
  @Prop({ type: String, enum: INSTALL_SOURCES, select: false })
  installSource?: InstallSource

  // Installer package name as the app reported it; empty when Android has none
  @Prop({ type: String, select: false })
  installerPackage?: string

  @Prop({ type: String, select: false })
  initiatingPackage?: string

  // App versions the device ran, newest last
  @Prop({
    type: [
      {
        versionCode: Number,
        versionName: String,
        installSource: { type: String, enum: INSTALL_SOURCES },
        installerPackage: String,
        appPackage: String,
        installedAt: Date,
        firstSeenAt: Date,
        lastSeenAt: Date,
        seeded: Boolean,
        _id: false,
      },
    ],
    default: undefined,
    select: false,
  })
  appVersionHistory?: AppVersionHistoryEntry[]

  // "{versionCode}|{versionName}|{installer}" of the newest history entry
  @Prop({ type: String, select: false })
  appVersionKey?: string

  // Last time the app reported the newest history entry's version
  @Prop({ type: Date, select: false })
  appVersionLastSeenAt?: Date

  @Prop({ type: Number, select: false })
  appVersionFlapCount?: number

  // Ids of the notices the user closed in the app, newest last; written by the heartbeat only
  @Prop({ type: [String], default: undefined, select: false })
  closedNoticeIds?: string[]

  // Last time the app was told to ask for a rating on Google Play
  @Prop({ type: Date, select: false })
  ratingAskedAt?: Date

  // Server hash of the phone's own id, used to recognise the phone after a reinstall
  @Prop({ type: String, select: false })
  phoneId?: string

  // Signing key of the app that reported phoneId; the phone's id differs per key
  @Prop({ type: String, select: false })
  phoneSigner?: string

  // Where phoneId came from: a completed sign-in, or a heartbeat. Only a
  // sign-in source proves that this phone connected the device.
  @Prop({ type: String, enum: PHONE_ID_SOURCES, select: false })
  phoneIdSource?: PhoneIdSource

  // Install that last registered or updated the device with a push address
  @Prop({ type: String, select: false })
  ownerInstallId?: string

  // App calls for this device from an install other than the owner, or with no install id
  @Prop({
    type: { count: Number, lastAt: Date, _id: false },
    default: undefined,
    select: false,
  })
  otherInstallCalls?: { count?: number; lastAt?: Date }

  // Package name of the app, as the app last reported it. Absent for builds
  // that send none, which run the original package.
  @Prop({ type: String, select: false })
  appPackage?: string

  // When a sign-in reconnect gave the device to a newer install. Calls of
  // every other install are then served as from a replaced install.
  @Prop({ type: Date, select: false })
  replacedInstallAt?: Date

  // The install that took the device over at replacedInstallAt
  @Prop({ type: String, select: false })
  replacingInstallId?: string

  // When that install first reported a received SMS or turned receiving on.
  // From then on, received SMS from a replaced install are dropped.
  @Prop({ type: Date, select: false })
  replacingInstallReceivesAt?: Date

  // Last heartbeat of a replaced install
  @Prop({ type: Date, select: false })
  replacedInstallLastSeenAt?: Date

  // Package name of that install. Null for builds that send none, which run
  // the original package.
  @Prop({ type: String, select: false })
  replacedInstallPackage?: string

  // set by { timestamps: true }; declared here for typing only, no @Prop
  createdAt?: Date
  updatedAt?: Date
}

export const DeviceSchema = SchemaFactory.createForClass(Device)

// Server-side state and credentials: readable on the document, never serialized
export const DEVICE_HIDDEN_FIELDS = [
  'apiKey',
  'fcmToken',
  'serial',
  'fcmTokenUpdatedAt',
  'fcmTokenInvalidatedAt',
  'fcmTokenInvalidReason',
  'configOverrides',
  'lastPendingPollAt',
  'installId',
  'pushInstallId',
  'pullInfo',
  'pushInfo',
  'lastClaimAt',
  'lastClaimId',
  'messagesLeftAt',
  'dispatchBusyUntil',
  'dispatchPriorityBusyUntil',
  'installSource',
  'installerPackage',
  'initiatingPackage',
  'appVersionHistory',
  'appVersionKey',
  'appVersionLastSeenAt',
  'appVersionFlapCount',
  'closedNoticeIds',
  'ratingAskedAt',
  'phoneId',
  'phoneSigner',
  'phoneIdSource',
  'ownerInstallId',
  'otherInstallCalls',
  'appPackage',
  'replacedInstallAt',
  'replacingInstallId',
  'replacingInstallReceivesAt',
  'replacedInstallLastSeenAt',
  'replacedInstallPackage',
  'turnedOffBy',
  'turnedOffAt',
  'turnedOffInstallId',
  'turnedOffKeyId',
] as const

// Clears the record of why the account turned the device off
export const DISCONNECT_RECORD_UNSET = {
  turnedOffBy: 1,
  turnedOffAt: 1,
  turnedOffInstallId: 1,
  turnedOffKeyId: 1,
} as const

// What deliveryMode is computed from
const DELIVERY_MODE_FIELDS = [
  'fcmToken',
  'fcmTokenInvalidatedAt',
  'lastHeartbeat',
  'pullInfo',
  'pushInfo',
  'configOverrides',
  'appVersionInfo',
  'appVersionCode',
]

DeviceSchema.set('toJSON', {
  transform: (doc, ret: Record<string, any>) => {
    // Left out when the query did not load every field it needs
    if (DELIVERY_MODE_FIELDS.every((field) => doc.isSelected(field))) {
      ret.deliveryMode = deliveryMode(ret)
    }
    for (const field of DEVICE_HIDDEN_FIELDS) delete ret[field]
    addSimToDevice(ret)
    return ret
  },
})

DeviceSchema.index({ user: 1 })

// Serves the offline check: devices without an open episode whose last
// heartbeat is in the watch range. Build on Atlas before deploying.
DeviceSchema.index({ 'offlineAlert.since': 1, lastHeartbeat: 1 })
// The same for the few devices with their own alert time, read on their own.
// Build on Atlas before deploying.
DeviceSchema.index(
  { 'offlineAlert.since': 1, lastHeartbeat: 1, offlineAlertAfterMinutes: 1 },
  { partialFilterExpression: { offlineAlertAfterMinutes: { $exists: true } } },
)
DeviceSchema.index({ 'offlineAlert.retryAt': 1 }, { sparse: true })
