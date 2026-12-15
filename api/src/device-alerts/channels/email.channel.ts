import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { MailService, TemplatedEmail } from '../../mail/mail.service'
import { appPublicUrl } from '../../mail/email-links'
import { deviceName } from '../../notifications/rules/notice-values'
import { User, UserDocument } from '../../users/schemas/user.schema'
import {
  AlertAccount,
  ChannelSendResult,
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

/** The UTC day of `now`, as 2026-12-14; the daily cap counts per day. */
export const utcDay = (now: Date): string => now.toISOString().slice(0, 10)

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
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  async offline(event: DeviceAlertEvent): Promise<ChannelSendResult> {
    if (emailsOff(event.account)) return 'skipped'
    const { account, device, offlineSince, settings, occurredAt } = event
    const day = utcDay(occurredAt)

    if (await this.reserve(account, day, settings.maxAlertsPerAccountPerDay)) {
      return this.send(
        {
          key: OFFLINE_EMAIL,
          userId: account._id,
          vars: {
            deviceName: deviceName(device),
            lastSeenAt: formatUtc(offlineSince),
            devicesUrl: devicesUrl(),
          },
          meta: { deviceId: String(device._id) },
        },
        () => this.release(account, day),
      )
    }

    // Above the cap: one summary a day instead of more alerts
    if (!(await this.reserveSummary(account, day))) return 'skipped'
    return this.send(
      {
        key: SUMMARY_EMAIL,
        userId: account._id,
        vars: {
          alertCount: String(settings.maxAlertsPerAccountPerDay),
          devicesUrl: devicesUrl(),
        },
        meta: { deviceId: String(device._id) },
      },
      () => this.releaseSummary(account, day),
    )
  }

  async online(event: DeviceAlertEvent): Promise<ChannelSendResult> {
    if (emailsOff(event.account)) return 'skipped'
    const { account, device, offlineSince, settings, occurredAt } = event
    const day = utcDay(occurredAt)
    if (
      !(await this.reserve(account, day, settings.maxAlertsPerAccountPerDay))
    ) {
      return 'skipped'
    }
    return this.send(
      {
        key: ONLINE_EMAIL,
        userId: account._id,
        vars: {
          deviceName: deviceName(device),
          offlineSince: formatUtc(offlineSince),
          onlineAt: formatUtc(occurredAt),
          devicesUrl: devicesUrl(),
        },
        meta: { deviceId: String(device._id) },
      },
      () => this.release(account, day),
    )
  }

  // The preferences are read again at send time. Only a sent email keeps what
  // it reserved. A failed send also throws, so the offline check can try again.
  private async send(
    email: TemplatedEmail,
    release: () => Promise<unknown>,
  ): Promise<ChannelSendResult> {
    let result: Awaited<ReturnType<MailService['sendTemplated']>>
    try {
      result = await this.mailService.sendTemplated({
        ...email,
        wanted: (user) => !emailsOff(user),
      })
    } catch (error) {
      await release()
      throw error
    }
    if (result === 'sent') return 'sent'
    await release()
    if (result === 'failed') throw new Error(`${email.key} email failed`)
    return 'skipped'
  }

  /**
   * Takes one of the account's device emails for `day` in one atomic write,
   * so concurrent sends cannot pass the cap. False when the cap is reached.
   */
  private async reserve(
    account: AlertAccount,
    day: string,
    cap: number,
  ): Promise<boolean> {
    const result = await this.userModel.updateOne(
      {
        _id: account._id,
        // A new day starts the count again; an older day takes no slot
        $or: [
          { 'deviceAlertEmails.day': { $exists: false } },
          { 'deviceAlertEmails.day': { $lt: day } },
          {
            'deviceAlertEmails.day': day,
            'deviceAlertEmails.count': { $lt: cap },
          },
        ],
      },
      [
        {
          $set: {
            deviceAlertEmails: {
              $cond: {
                if: { $eq: ['$deviceAlertEmails.day', day] },
                then: {
                  day: '$deviceAlertEmails.day',
                  count: { $add: ['$deviceAlertEmails.count', 1] },
                  summary: '$deviceAlertEmails.summary',
                },
                else: { day: { $literal: day }, count: 1 },
              },
            },
          },
        },
      ],
      { updatePipeline: true, timestamps: false },
    )
    return result.modifiedCount > 0
  }

  // The one summary of the day, also taken atomically
  private async reserveSummary(
    account: AlertAccount,
    day: string,
  ): Promise<boolean> {
    const result = await this.userModel.updateOne(
      {
        _id: account._id,
        'deviceAlertEmails.day': day,
        'deviceAlertEmails.summary': { $ne: true },
      },
      { $set: { 'deviceAlertEmails.summary': true } },
      { timestamps: false },
    )
    return result.modifiedCount > 0
  }

  // A failed email does not use up a slot of the day
  private async release(account: AlertAccount, day: string): Promise<void> {
    await this.userModel.updateOne(
      {
        _id: account._id,
        'deviceAlertEmails.day': day,
        'deviceAlertEmails.count': { $gt: 0 },
      },
      { $inc: { 'deviceAlertEmails.count': -1 } },
      { timestamps: false },
    )
  }

  private async releaseSummary(
    account: AlertAccount,
    day: string,
  ): Promise<void> {
    await this.userModel.updateOne(
      { _id: account._id, 'deviceAlertEmails.day': day },
      { $unset: { 'deviceAlertEmails.summary': 1 } },
      { timestamps: false },
    )
  }
}
