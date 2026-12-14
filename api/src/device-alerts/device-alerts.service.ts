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
  ChannelSwitch,
  DeviceAlertSettings,
  resolveDeviceAlertSettings,
} from './device-alert-settings'
import {
  offlineBefore,
  SkipReason,
  watchSkipReason,
  watchWindowStart,
  withinRepeatWindow,
} from './watch-rules'
import {
  AlertAccount,
  AlertDevice,
  DEVICE_ALERT_CHANNELS,
  DeviceAlertChannel,
  DeviceAlertEvent,
} from './channels/device-alert-channel'

// Devices handled per run; the rest wait for the next run five minutes later
export const OFFLINE_CHECK_BATCH = 1000

const ACCOUNT_FIELDS =
  '_id email isBanned accountDeletionRequestedAt emailPreferences notificationPreferences'

const DEVICE_FIELDS =
  '_id user name brand model enabled offlineAlertsEnabled lastHeartbeat appVersionCode appVersionInfo.versionCode offlineAlertNotifiedAt'

type CandidateDevice = AlertDevice & {
  enabled?: boolean
  offlineAlertsEnabled?: boolean
  appVersionCode?: number
  appVersionInfo?: { versionCode?: number }
  offlineAlertNotifiedAt?: Date
}

type Account = AlertAccount & {
  isBanned?: boolean
  accountDeletionRequestedAt?: Date | null
}

export interface OfflineCheckSummary {
  enabled: boolean
  /** This run set alertsSince and checked nothing. */
  started: boolean
  candidates: number
  alerted: number
  skipped: Partial<Record<SkipReason, number>>
  /** A heartbeat came in between the read and the write. */
  raced: number
}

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
  ) {}

  /** Read every time, so an admin change applies at the next run. */
  async settings(): Promise<DeviceAlertSettings> {
    const doc = await this.settingsModel
      .findOne({ key: DEVICE_ALERT_SETTINGS_KEY })
      .lean()
    return resolveDeviceAlertSettings(doc, this.channelDefaults())
  }

  channelDefaults(): Record<string, ChannelSwitch> {
    return Object.fromEntries(
      this.channels.map((channel) => [channel.key, channel.defaults]),
    )
  }

  /**
   * Opens an episode on every watched device that went silent: an alert on
   * the channels that are on, or a skipped episode that says why not. Either
   * way the device leaves the query until its next heartbeat.
   */
  async checkOffline(now = new Date()): Promise<OfflineCheckSummary> {
    const settings = await this.settings()
    const summary: OfflineCheckSummary = {
      enabled: settings.enabled,
      started: false,
      candidates: 0,
      alerted: 0,
      skipped: {},
      raced: 0,
    }
    if (!settings.enabled) return summary

    // First run: alerts start now. Devices already offline never alert.
    if (!settings.alertsSince) {
      await this.settingsModel.updateOne(
        { key: DEVICE_ALERT_SETTINGS_KEY },
        { $set: { alertsSince: now } },
        { upsert: true },
      )
      summary.started = true
      return summary
    }

    // Served by { 'offlineAlert.since': 1, lastHeartbeat: 1 }
    const devices = (await this.deviceModel
      .find({
        'offlineAlert.since': null,
        lastHeartbeat: {
          $gte: watchWindowStart(settings, now),
          $lt: offlineBefore(settings, now),
        },
      })
      .sort({ lastHeartbeat: 1 })
      .limit(OFFLINE_CHECK_BATCH)
      .select(DEVICE_FIELDS)
      .lean()) as unknown as CandidateDevice[]
    summary.candidates = devices.length
    if (!devices.length) return summary

    const userIds = [...new Set(devices.map((d) => String(d.user)))].map(
      (id) => new Types.ObjectId(id),
    )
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
      const account = accounts.get(String(device.user)) ?? null
      const reason =
        watchSkipReason(
          device,
          account,
          plans.get(String(device.user)) ?? 'free',
          settings,
          now,
        ) ?? (withinRepeatWindow(device, settings, now) ? 'repeat' : null)

      if (reason) {
        const opened = await this.openEpisode(device, {
          since: device.lastHeartbeat,
          skipped: reason,
        })
        if (opened) summary.skipped[reason] = (summary.skipped[reason] ?? 0) + 1
        else summary.raced += 1
        continue
      }

      const channels = this.channels.filter(
        (channel) => settings.channels[channel.key]?.enabled,
      )
      const opened = await this.openEpisode(
        device,
        {
          since: device.lastHeartbeat,
          notifiedAt: now,
          channels: channels.map((channel) => channel.key),
        },
        now,
      )
      if (!opened) {
        summary.raced += 1
        continue
      }
      summary.alerted += 1
      await this.send(channels, 'offline', {
        account: account as Account,
        device,
        offlineSince: device.lastHeartbeat,
        occurredAt: now,
        settings,
      })
    }
    return summary
  }

  /**
   * Closes the open episode of a device that sent a heartbeat. One update,
   * and only for a device that has one. The back-online messages go out
   * without being awaited; this never throws.
   */
  async closeEpisode(
    deviceId: Types.ObjectId | string,
    now: Date,
  ): Promise<void> {
    try {
      const previous = (await this.deviceModel
        .findOneAndUpdate(
          { _id: deviceId, offlineAlert: { $exists: true } },
          { $unset: { offlineAlert: 1 } },
          {
            timestamps: false,
            projection: {
              user: 1,
              name: 1,
              brand: 1,
              model: 1,
              offlineAlert: 1,
            },
          },
        )
        .lean()) as unknown as
        (AlertDevice & { offlineAlert?: Device['offlineAlert'] }) | null
      const alert = previous?.offlineAlert
      if (!alert?.notifiedAt || !alert.channels?.length) return
      void this.sendBackOnline(
        previous,
        alert.since,
        alert.channels,
        now,
      ).catch((error) =>
        this.logger.error(
          `Back-online alert for device ${deviceId} failed: ${error?.message ?? error}`,
        ),
      )
    } catch (error) {
      this.logger.error(
        `Could not close the offline episode of device ${deviceId}: ${error?.message ?? error}`,
      )
    }
  }

  private async sendBackOnline(
    device: AlertDevice,
    offlineSince: Date,
    sentTo: string[],
    now: Date,
  ): Promise<void> {
    const settings = await this.settings()
    if (!settings.enabled) return
    const channels = this.channels.filter(
      (channel) =>
        channel.online &&
        sentTo.includes(channel.key) &&
        settings.channels[channel.key]?.enabled &&
        settings.channels[channel.key]?.backOnline,
    )
    if (!channels.length) return
    const account = (await this.userModel
      .findById(device.user)
      .select(ACCOUNT_FIELDS)
      .lean()) as unknown as Account | null
    if (!account || account.isBanned || account.accountDeletionRequestedAt) {
      return
    }
    await this.send(channels, 'online', {
      account,
      device: { ...device, lastHeartbeat: now },
      offlineSince,
      occurredAt: now,
      settings,
    })
  }

  // Each channel fails alone
  private async send(
    channels: DeviceAlertChannel[],
    kind: 'offline' | 'online',
    event: DeviceAlertEvent,
  ): Promise<void> {
    for (const channel of channels) {
      try {
        await (kind === 'offline'
          ? channel.offline(event)
          : channel.online?.(event))
      } catch (error) {
        this.logger.error(
          `Device ${kind} alert on ${channel.key} failed for device ${event.device._id}: ${error?.message ?? error}`,
        )
      }
    }
  }

  // Only when no heartbeat came in since the read: the filter holds the read value
  private async openEpisode(
    device: CandidateDevice,
    offlineAlert: Device['offlineAlert'],
    notifiedAt?: Date,
  ): Promise<boolean> {
    const result = await this.deviceModel.updateOne(
      {
        _id: device._id,
        'offlineAlert.since': null,
        lastHeartbeat: device.lastHeartbeat,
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
    const names = new Map<string, string>()
    for (const subscription of subscriptions as any[]) {
      const name = subscription.plan?.name
      if (typeof name === 'string') names.set(String(subscription.user), name)
    }
    return names
  }
}
