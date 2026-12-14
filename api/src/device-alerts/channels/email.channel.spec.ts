import { Types } from 'mongoose'
import { resolveDeviceAlertSettings } from '../device-alert-settings'
import { DeviceAlertEvent } from './device-alert-channel'
import {
  EmailAlertChannel,
  formatUtc,
  OFFLINE_EMAIL,
  ONLINE_EMAIL,
  SUMMARY_EMAIL,
  utcDayStart,
} from './email.channel'

const NOW = new Date('2026-12-14T12:00:00Z')
const SINCE = new Date('2026-12-14T09:30:00Z')

describe('EmailAlertChannel', () => {
  let mailService: { sendTemplated: jest.Mock }
  let sentEmailModel: { countDocuments: jest.Mock; exists: jest.Mock }
  let channel: EmailAlertChannel
  const userId = new Types.ObjectId()
  const deviceId = new Types.ObjectId()

  const event = (over: Partial<DeviceAlertEvent> = {}): DeviceAlertEvent => ({
    account: { _id: userId },
    device: {
      _id: deviceId,
      user: userId,
      brand: 'samsung',
      model: 'SM-A346E',
    },
    offlineSince: SINCE,
    occurredAt: NOW,
    settings: resolveDeviceAlertSettings({ maxAlertsPerAccountPerDay: 2 }, {}),
    ...over,
  })

  beforeEach(() => {
    mailService = { sendTemplated: jest.fn().mockResolvedValue('sent') }
    sentEmailModel = {
      countDocuments: jest.fn().mockResolvedValue(0),
      exists: jest.fn().mockResolvedValue(null),
    }
    channel = new EmailAlertChannel(mailService as any, sentEmailModel as any)
  })

  it('sends the offline email with the device and its last heartbeat', async () => {
    await channel.offline(event())

    expect(mailService.sendTemplated).toHaveBeenCalledWith({
      key: OFFLINE_EMAIL,
      userId,
      vars: {
        deviceName: 'samsung SM-A346E',
        lastSeenAt: formatUtc(SINCE),
        devicesUrl: expect.stringMatching(/\/dashboard$/),
      },
      meta: { deviceId: String(deviceId) },
    })
    expect(formatUtc(SINCE)).toBe('14 Dec 2026, 09:30 UTC')
  })

  it('counts only sent device emails of the current UTC day', async () => {
    await channel.offline(event())

    expect(sentEmailModel.countDocuments).toHaveBeenCalledWith({
      user: userId,
      sentAt: { $gte: utcDayStart(NOW) },
      type: { $in: [OFFLINE_EMAIL, ONLINE_EMAIL] },
      status: 'sent',
    })
    expect(utcDayStart(NOW)).toEqual(new Date('2026-12-14T00:00:00Z'))
  })

  it('sends one summary in place of alerts above the daily cap', async () => {
    sentEmailModel.countDocuments.mockResolvedValue(2)

    await channel.offline(event())

    expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
    expect(mailService.sendTemplated).toHaveBeenCalledWith(
      expect.objectContaining({
        key: SUMMARY_EMAIL,
        vars: expect.objectContaining({ alertCount: '2' }),
      }),
    )
  })

  it('sends no second summary on the same day', async () => {
    sentEmailModel.countDocuments.mockResolvedValue(3)
    sentEmailModel.exists.mockResolvedValue({ _id: 'x' })

    await channel.offline(event())

    expect(sentEmailModel.exists).toHaveBeenCalledWith({
      user: userId,
      type: SUMMARY_EMAIL,
      status: 'sent',
      sentAt: { $gte: utcDayStart(NOW) },
    })
    expect(mailService.sendTemplated).not.toHaveBeenCalled()
  })

  it.each([
    [
      'the device offline email',
      { notificationPreferences: { deviceOfflineEmail: false } },
    ],
    ['product emails', { emailPreferences: { productEmails: false } }],
  ])('sends nothing when the account turned off %s', async (_, prefs) => {
    await channel.offline(event({ account: { _id: userId, ...prefs } }))
    await channel.online(event({ account: { _id: userId, ...prefs } }))

    expect(mailService.sendTemplated).not.toHaveBeenCalled()
  })

  it('sends the back-online email', async () => {
    const back = new Date('2026-12-14T12:05:00Z')

    await channel.online(event({ occurredAt: back }))

    expect(mailService.sendTemplated).toHaveBeenCalledWith(
      expect.objectContaining({
        key: ONLINE_EMAIL,
        vars: expect.objectContaining({
          offlineSince: '14 Dec 2026, 09:30 UTC',
          onlineAt: '14 Dec 2026, 12:05 UTC',
        }),
      }),
    )
  })

  it('sends no back-online email above the daily cap', async () => {
    sentEmailModel.countDocuments.mockResolvedValue(2)

    await channel.online(event())

    expect(mailService.sendTemplated).not.toHaveBeenCalled()
  })
})
