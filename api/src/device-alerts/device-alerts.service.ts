import { Inject, Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import { Device, DeviceDocument } from '../gateway/schemas/device.schema'
import { User, UserDocument } from '../users/schemas/user.schema'
import {
  Subscription,
  SubscriptionDocument,
} from '../billing/schemas/subscription.schema'
import {
  DEVICE_ALERT_SETTINGS_KEY,
  DeviceAlertSetting,
  DeviceAlertSettingDocument,
} from './schemas/device-alert-settings.schema'
import {
  ChannelOutcome,
  DeviceAlertLog,
  DeviceAlertLogDocument,
} from './schemas/device-alert-log.schema'
import {
  ChannelSwitch,
  DeviceAlertSettings,
  resolveDeviceAlertSettings,
} from './rules/device-alert-settings'
import {
  offlineDecision,
  offlineReads,
  planNamesByUser,
  runRestarts,
  SkipReason,
  watchSkipReason,
  watchWindowStart,
} from './rules/watch-rules'
import { jobMinutes } from '../gateway/tasks/heartbeat-check.task'
import {
  AlertAccount,
  AlertDevice,
  DEVICE_ALERT_CHANNELS,
  DeviceAlertChannel,
  DeviceAlertEvent,
} from './channels/device-alert-channel'

// Devices handled per run and query; the rest wait for the next run five
// minutes later
export const OFFLINE_CHECK_BATCH = 1000
// Pages of devices that all wait for their own limit that one run reads
// past, so they cannot hide devices that went offline after them
export const OFFLINE_CHECK_PAGES = 5
// A channel that failed gets one more try after this
export const CHANNEL_RETRY_MS = 15 * 60 * 1000

const ACCOUNT_FIELDS =
  '_id email isBanned accountDeletionRequestedAt emailPreferences notificationPreferences'

const DEVICE_FIELDS =
  '_id user name brand model enabled offlineAlertsEnabled offlineAlertAfterMinutes lastHeartbeat appVersionCode appVersionInfo.versionCode configOverrides offlineAlertNotifiedAt offlineAlert'

type CandidateDevice = AlertDevice & {
  enabled?: boolean
  offlineAlertsEnabled?: boolean
  offlineAlertAfterMinutes?: number | null
  appVersionCode?: number
  appVersionInfo?: { versionCode?: number }
  configOverrides?: Record<string, unknown> | null
  offlineAlertNotifiedAt?: Date
  offlineAlert?: Device['offlineAlert'] | null
}

type Account = AlertAccount & {
  isBanned?: boolean
  accountDeletionRequestedAt?: Date | null
}

/** The device as it was before the heartbeat that closed its episode. */
export type ClosedEpisodeDevice = AlertDevice & {
  offlineAlert?: Device['offlineAlert'] | null
}

export interface OfflineCheckSummary {
  enabled: boolean
  /** This run set alertsSince (first run, or first after a gap) and checked nothing. */
  started: boolean
  candidates: number
  alerted: number
  skipped: Partial<Record<SkipReason, number>>
  /** Read, but not past the device's own limit. */
  waiting: number
  /** A heartbeat came in between the read and the write. */
  raced: number
  /** Devices that threw; the run went on without them. */
  failed: number
  /** Alerts sent again on the channels that failed the first time. */
  retried: number
}

const failedKeys = (outcomes: ChannelOutcome[]): string[] =>
  outcomes
    .filter((outcome) => outcome.result === 'failed')
    .map((outcome) => outcome.channel)

@Injectable()
export class DeviceAlertsService {
  private readonly logger = new Logger(DeviceAlertsService.name)

  constructor(
    @InjectModel(Device.name)
    private readonly deviceModel: Model<DeviceDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Subscription.name)
    private readonly subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(DeviceAlertSetting.name)
    private readonly settingsModel: Model<DeviceAlertSettingDocument>,
    @Inject(DEVICE_ALERT_CHANNELS)
    private readonly channels: DeviceAlertChannel[],
    @InjectModel(DeviceAlertLog.name)
    private readonly logModel: Model<DeviceAlertLogDocument>,
  ) {}

  /** Read every time, so an admin change applies at the next run. */
  async settings(): Promise<DeviceAlertSettings> {
    const doc = await this.settingsModel
      .findOne({ key: DEVICE_ALERT_SETTINGS_KEY })
      .lean()
    return resolveDeviceAlertSettings(doc, this.channelDefaults())
  }

  /** The time of a device without its own. Undefined when it cannot be read. */
  async defaultOfflineAfterMinutes(): Promise<number | undefined> {
    try {
      return (await this.settings()).offlineAfterMinutes
    } catch (error) {
      this.logger.warn(
        `Offline alert settings not read: ${error?.message ?? error}`,
      )
      return undefined
    }
  }

  channelDefaults(): Record<string, ChannelSwitch> {
    return Object.fromEntries(
      this.channels.map((channel) => [channel.key, channel.defaults]),
    )
  }

  /**
   * Opens an episode on every watched device that went silent: an alert on
   * the channels that are on, or a skipped episode that says why not. Either
   * way the device leaves the query until its next heartbeat. A 'repeat'
   * episode holds retryAt, and turns into an alert once that time is past.
   */
  async checkOffline(now = new Date()): Promise<OfflineCheckSummary> {
    const settings = await this.settings()
    const summary: OfflineCheckSummary = {
      enabled: settings.enabled,
      started: false,
      candidates: 0,
      alerted: 0,
      skipped: {},
      waiting: 0,
      raced: 0,
      failed: 0,
      retried: 0,
    }
    if (!settings.enabled) return summary

    // First run, or the first after a gap (API down, alerts off): alerts start
    // now, so devices that could not report meanwhile do not alert. Repeat
    // episodes due later become silent-too-long on purpose: fail safe.
    const restart = runRestarts(settings, now)
    await this.settingsModel.updateOne(
      { key: DEVICE_ALERT_SETTINGS_KEY },
      { $set: { lastRunAt: now, ...(restart && { alertsSince: now }) } },
      { upsert: true },
    )
    if (restart) {
      summary.started = true
      return summary
    }

    // Served by { 'offlineAlert.retryAt': 1 }
    const due = await this.deviceModel
      .find({
        'offlineAlert.retryAt': { $lte: now },
        user: { $ne: null },
      })
      .sort({ 'offlineAlert.retryAt': 1 })
      .limit(OFFLINE_CHECK_BATCH)
      .select(DEVICE_FIELDS)
      .lean()
    await this.checkDevices(
      due as unknown as CandidateDevice[],
      settings,
      now,
      summary,
    )

    for (const read of offlineReads(settings, now)) {
      await this.checkSilent(read, settings, now, summary)
    }
    return summary
  }

  // Devices within their own limit stay in the query. A full page of only
  // those: read on past them.
  private async checkSilent(
    { own, filter, before }: ReturnType<typeof offlineReads>[number],
    settings: DeviceAlertSettings,
    now: Date,
    summary: OfflineCheckSummary,
  ): Promise<void> {
    const seen = new Set<string>()
    let after = watchWindowStart(settings, now, own)
    for (let page = 1; page <= OFFLINE_CHECK_PAGES; page++) {
      // Served by { 'offlineAlert.since': 1, lastHeartbeat: 1 }, or its
      // partial twin for devices with their own time
      const read = (await this.deviceModel
        .find({
          'offlineAlert.since': null,
          lastHeartbeat: { $gte: after, $lt: before },
          user: { $ne: null },
          ...filter,
        })
        .sort({ lastHeartbeat: 1 })
        .limit(OFFLINE_CHECK_BATCH)
        .select(DEVICE_FIELDS)
        .lean()) as unknown as CandidateDevice[]
      const fresh = read.filter((device) => !seen.has(String(device._id)))
      if (read.length === OFFLINE_CHECK_BATCH && !fresh.length) {
        this.logger.warn(
          `Offline check: a full page of devices shares one heartbeat time; devices past them were not checked`,
        )
        break
      }
      const waitingBefore = summary.waiting
      await this.checkDevices(fresh, settings, now, summary)
      const allWaiting =
        fresh.length > 0 && summary.waiting - waitingBefore === fresh.length
      if (read.length < OFFLINE_CHECK_BATCH || !allWaiting) break
      if (page === OFFLINE_CHECK_PAGES) {
        this.logger.warn(
          `Offline check: ${OFFLINE_CHECK_PAGES} full pages of devices wait for their own limit; devices past them were not checked`,
        )
        break
      }
      for (const device of fresh) seen.add(String(device._id))
      after = fresh[fresh.length - 1].lastHeartbeat as Date
    }
  }

  private async checkDevices(
    devices: CandidateDevice[],
    settings: DeviceAlertSettings,
    now: Date,
    summary: OfflineCheckSummary,
  ): Promise<void> {
    summary.candidates += devices.length
    if (!devices.length) return

    const userIds = [...new Set(devices.map((d) => String(d.user)))]
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id))
    const accounts = new Map(
      (
        (await this.userModel
          .find({ _id: { $in: userIds } })
          .select(ACCOUNT_FIELDS)
          .lean()) as unknown as Account[]
      ).map((account) => [String(account._id), account]),
    )
    const plans = settings.plans.length
      ? await this.planNames(userIds)
      : new Map<string, string>()

    for (const device of devices) {
      try {
        await this.checkDevice(
          device,
          accounts.get(String(device.user)) ?? null,
          plans.get(String(device.user)) ?? 'free',
          settings,
          now,
          summary,
        )
      } catch (error) {
        summary.failed += 1
        this.logger.error(
          `Offline check of device ${device._id} failed: ${error?.message ?? error}`,
        )
      }
    }
  }

  // A device without an episode, or one whose 'repeat' episode is due
  private async checkDevice(
    device: CandidateDevice,
    account: Account | null,
    planName: string,
    settings: DeviceAlertSettings,
    now: Date,
    summary: OfflineCheckSummary,
  ): Promise<void> {
    const episode = device.offlineAlert?.since ? device.offlineAlert : null
    if (episode?.notifiedAt) {
      await this.retryChannels(
        device,
        episode,
        account,
        planName,
        settings,
        now,
        summary,
      )
      return
    }
    const decision = offlineDecision(
      device,
      account,
      planName,
      settings,
      now,
      jobMinutes(device),
    )
    if (decision.action === 'wait') {
      summary.waiting += 1
      return
    }
    const since = episode?.since ?? (device.lastHeartbeat as Date)

    if (decision.action === 'skip') {
      const { reason, retryAt } = decision
      const opened = await this.openEpisode(device, episode, {
        since,
        skipped: reason,
        ...(retryAt && { retryAt }),
      })
      if (!opened) {
        summary.raced += 1
        return
      }
      summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1
      this.log({ device, event: 'skipped', since, at: now, reason })
      return
    }

    const channels = this.channels.filter(
      (channel) => settings.channels[channel.key]?.enabled,
    )
    const opened = await this.openEpisode(
      device,
      episode,
      {
        since,
        notifiedAt: now,
        channels: channels.map((channel) => channel.key),
      },
      now,
    )
    if (!opened) {
      summary.raced += 1
      return
    }
    summary.alerted += 1
    const outcomes = await this.send(channels, 'offline', {
      account: account as Account,
      device,
      offlineSince: since,
      occurredAt: now,
      settings,
    })
    // Logs 'retry' before the retry is set; if that update fails, no retry runs
    this.log({
      device,
      event: 'offline',
      since,
      at: now,
      channels: outcomes.map((outcome) =>
        outcome.result === 'failed' ? { ...outcome, result: 'retry' } : outcome,
      ),
    })
    const failed = failedKeys(outcomes)
    if (!failed.length) return
    // One more try for the channels that failed, while the episode is open
    await this.deviceModel.updateOne(
      { _id: device._id, 'offlineAlert.notifiedAt': now },
      {
        $set: {
          'offlineAlert.retryAt': new Date(now.getTime() + CHANNEL_RETRY_MS),
          'offlineAlert.retryChannels': failed,
        },
      },
      { timestamps: false },
    )
  }

  // An alert whose channels partly failed: those channels once more
  private async retryChannels(
    device: CandidateDevice,
    episode: NonNullable<Device['offlineAlert']>,
    account: Account | null,
    planName: string,
    settings: DeviceAlertSettings,
    now: Date,
    summary: OfflineCheckSummary,
  ): Promise<void> {
    const claimed = await this.deviceModel.updateOne(
      { _id: device._id, 'offlineAlert.retryAt': episode.retryAt },
      {
        $unset: { 'offlineAlert.retryAt': 1, 'offlineAlert.retryChannels': 1 },
      },
      { timestamps: false },
    )
    if (!claimed.modifiedCount) {
      summary.raced += 1
      return
    }
    const reason = watchSkipReason(
      device,
      account,
      planName,
      settings,
      now,
      jobMinutes(device),
    )
    if (reason && reason !== 'not-offline') {
      summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1
      this.log({
        device,
        event: 'skipped',
        since: episode.since,
        at: now,
        reason,
        retry: true,
      })
      return
    }
    const channels = this.channels.filter(
      (channel) =>
        episode.retryChannels?.includes(channel.key) &&
        settings.channels[channel.key]?.enabled,
    )
    if (!channels.length) {
      // Turned off since the first try: the history must not keep 'retry'
      this.log({
        device,
        event: 'offline',
        since: episode.since,
        at: now,
        channels: (episode.retryChannels ?? []).map((channel) => ({
          channel,
          result: 'skipped' as const,
        })),
        retry: true,
      })
      return
    }
    summary.retried += 1
    const outcomes = await this.send(channels, 'offline', {
      account: account as Account,
      device,
      offlineSince: episode.since,
      occurredAt: now,
      settings,
    })
    this.log({
      device,
      event: 'offline',
      since: episode.since,
      at: now,
      channels: outcomes,
      retry: true,
    })
    const failed = failedKeys(outcomes)
    if (!failed.length) return
    // Never delivered: no back-online message on these channels
    await this.deviceModel.updateOne(
      { _id: device._id, 'offlineAlert.since': episode.since },
      { $pull: { 'offlineAlert.channels': { $in: failed } } },
      { timestamps: false },
    )
  }

  /**
   * Called after a heartbeat whose write removed an open episode. `previous`
   * is the device before that write. The back-online messages go out without
   * being awaited; this never throws.
   */
  episodeClosed(previous: ClosedEpisodeDevice | null, now: Date): void {
    try {
      const alert = previous?.offlineAlert
      if (!alert?.notifiedAt) return
      // A channel still waiting for its retry has not delivered the alert
      const delivered = (alert.channels ?? []).filter(
        (key) => !alert.retryChannels?.includes(key),
      )
      const device: AlertDevice = {
        _id: previous._id,
        user: previous.user,
        name: previous.name,
        brand: previous.brand,
        model: previous.model,
      }
      const sending = delivered.length
        ? this.sendBackOnline(device, alert.since, delivered, now)
        : Promise.resolve([])
      void sending
        .catch((error): ChannelOutcome[] => {
          this.logger.error(
            `Back-online alert for device ${device._id} failed: ${error?.message ?? error}`,
          )
          return []
        })
        .then((channels) =>
          this.log({
            device,
            event: 'online',
            since: alert.since,
            at: now,
            ...(channels.length ? { channels } : {}),
            durationMs: now.getTime() - new Date(alert.since).getTime(),
          }),
        )
    } catch (error) {
      this.logger.error(
        `Could not handle the closed episode of device ${previous?._id}: ${error?.message ?? error}`,
      )
    }
  }

  private async sendBackOnline(
    device: AlertDevice,
    offlineSince: Date,
    sentTo: string[],
    now: Date,
  ): Promise<ChannelOutcome[]> {
    const settings = await this.settings()
    if (!settings.enabled) return []
    const channels = this.channels.filter(
      (channel) =>
        channel.online &&
        sentTo.includes(channel.key) &&
        settings.channels[channel.key]?.enabled &&
        settings.channels[channel.key]?.backOnline,
    )
    if (!channels.length) return []
    const account = (await this.userModel
      .findById(device.user)
      .select(ACCOUNT_FIELDS)
      .lean()) as unknown as Account | null
    if (!account || account.isBanned || account.accountDeletionRequestedAt) {
      return []
    }
    return this.send(channels, 'online', {
      account,
      device: { ...device, lastHeartbeat: now },
      offlineSince,
      occurredAt: now,
      settings,
    })
  }

  // Each channel fails alone. Answers what each channel did.
  private async send(
    channels: DeviceAlertChannel[],
    kind: 'offline' | 'online',
    event: DeviceAlertEvent,
  ): Promise<ChannelOutcome[]> {
    const outcomes: ChannelOutcome[] = []
    for (const channel of channels) {
      try {
        const result = await (kind === 'offline'
          ? channel.offline(event)
          : channel.online?.(event))
        outcomes.push({
          channel: channel.key,
          result: result === 'skipped' ? 'skipped' : 'sent',
        })
      } catch (error) {
        outcomes.push({ channel: channel.key, result: 'failed' })
        this.logger.error(
          `Device ${kind} alert on ${channel.key} failed for device ${event.device._id}: ${error?.message ?? error}`,
        )
      }
    }
    return outcomes
  }

  // Never awaited and never throws: an alert does not wait for its entry,
  // and a failed write only loses the entry
  private log(
    entry: Omit<DeviceAlertLog, 'user' | 'device'> & {
      device: Pick<AlertDevice, '_id' | 'user'>
    },
  ): void {
    try {
      const { device, ...rest } = entry
      void this.logModel
        .create({ ...rest, user: device.user, device: device._id })
        .catch((error) => this.logFailed(device._id, error))
    } catch (error) {
      this.logFailed(entry.device?._id, error)
    }
  }

  private logFailed(deviceId: unknown, error: any): void {
    this.logger.warn(
      `Device alert log entry for device ${deviceId} not stored: ${error?.message ?? error}`,
    )
  }

  // Only when no heartbeat came in since the read and the episode is as read:
  // the filter holds the read values
  private async openEpisode(
    device: CandidateDevice,
    episode: Device['offlineAlert'] | null,
    offlineAlert: Device['offlineAlert'],
    notifiedAt?: Date,
  ): Promise<boolean> {
    const result = await this.deviceModel.updateOne(
      {
        _id: device._id,
        ...(episode
          ? { 'offlineAlert.retryAt': episode.retryAt }
          : { 'offlineAlert.since': null }),
        lastHeartbeat: device.lastHeartbeat,
        // The switches and the time as read, so a change after the read wins
        enabled: device.enabled === true ? true : { $ne: true },
        offlineAlertsEnabled:
          device.offlineAlertsEnabled === false ? false : { $ne: false },
        offlineAlertAfterMinutes: device.offlineAlertAfterMinutes ?? null,
      },
      {
        $set: {
          offlineAlert,
          ...(notifiedAt && { offlineAlertNotifiedAt: notifiedAt }),
        },
      },
      { timestamps: false },
    )
    return result.modifiedCount > 0
  }

  // An account without an active subscription is on the free plan
  private async planNames(
    userIds: Types.ObjectId[],
  ): Promise<Map<string, string>> {
    const subscriptions = await this.subscriptionModel
      .find({ user: { $in: userIds }, isActive: true })
      .select('user plan')
      .populate('plan', 'name')
      .lean()
    return planNamesByUser(subscriptions as any[])
  }
}
