import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { MailService } from '../../mail/mail.service'
import {
  SentEmail,
  SentEmailDocument,
} from '../../mail/schemas/sent-email.schema'
import { appPublicUrl } from '../../mail/email-links'
import { deviceName } from '../../notifications/rules/notice-values'
import {
  AlertAccount,
  DeviceAlertChannel,
  DeviceAlertEvent,
} from './device-alert-channel'

export const OFFLINE_EMAIL = 'O1'
export const ONLINE_EMAIL = 'O2'
export const SUMMARY_EMAIL = 'O3'

const utcDateTime = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
})

export const formatUtc = (date: Date): string =>
  `${utcDateTime.format(date)} UTC`

/** Start of the UTC day; the daily cap counts from here. */
export const utcDayStart = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

export const devicesUrl = (): string => `${appPublicUrl()}/dashboard`

/** The account turned these emails off, or all product emails. */
export const emailsOff = (account: AlertAccount): boolean =>
  account.emailPreferences?.productEmails === false ||
  account.notificationPreferences?.deviceOfflineEmail === false

@Injectable()
export class EmailAlertChannel implements DeviceAlertChannel {
  readonly key = 'email'
  readonly defaults = { enabled: true, backOnline: false }

  constructor(
    private readonly mailService: MailService,
    @InjectModel(SentEmail.name)
    private readonly sentEmailModel: Model<SentEmailDocument>,
  ) {}

  async offline(event: DeviceAlertEvent): Promise<void> {
    if (emailsOff(event.account)) return
    const { account, device, offlineSince, settings, occurredAt } = event
    const dayStart = utcDayStart(occurredAt)

    if (
      (await this.sentToday(account, dayStart)) >=
      settings.maxAlertsPerAccountPerDay
    ) {
      // Above the cap: one summary a day instead of more alerts
      const summarySent = await this.sentEmailModel.exists({
        user: account._id,
        type: SUMMARY_EMAIL,
        status: 'sent',
        sentAt: { $gte: dayStart },
      })
      if (summarySent) return
      await this.mailService.sendTemplated({
        key: SUMMARY_EMAIL,
        userId: account._id,
        vars: {
          alertCount: String(settings.maxAlertsPerAccountPerDay),
          devicesUrl: devicesUrl(),
        },
        meta: { deviceId: String(device._id) },
      })
      return
    }

    await this.mailService.sendTemplated({
      key: OFFLINE_EMAIL,
      userId: account._id,
      vars: {
        deviceName: deviceName(device),
        lastSeenAt: formatUtc(offlineSince),
        devicesUrl: devicesUrl(),
      },
      meta: { deviceId: String(device._id) },
    })
  }

  async online(event: DeviceAlertEvent): Promise<void> {
    if (emailsOff(event.account)) return
    const { account, device, offlineSince, settings, occurredAt } = event
    const dayStart = utcDayStart(occurredAt)
    if (
      (await this.sentToday(account, dayStart)) >=
      settings.maxAlertsPerAccountPerDay
    ) {
      return
    }
    await this.mailService.sendTemplated({
      key: ONLINE_EMAIL,
      userId: account._id,
      vars: {
        deviceName: deviceName(device),
        offlineSince: formatUtc(offlineSince),
        onlineAt: formatUtc(occurredAt),
        devicesUrl: devicesUrl(),
      },
      meta: { deviceId: String(device._id) },
    })
  }

  // Served by the { user, sentAt } index
  private sentToday(account: AlertAccount, dayStart: Date): Promise<number> {
    return this.sentEmailModel.countDocuments({
      user: account._id,
      sentAt: { $gte: dayStart },
      type: { $in: [OFFLINE_EMAIL, ONLINE_EMAIL] },
      status: 'sent',
    })
  }
}
