import { Types } from 'mongoose'
import { resolveDeviceAlertSettings } from '../rules/device-alert-settings'
import { DeviceAlertEvent } from './device-alert-channel'
import {
  EmailAlertChannel,
  formatUtc,
  OFFLINE_EMAIL,
  ONLINE_EMAIL,
  SUMMARY_EMAIL,
  utcDay,
} from './email.channel'

const NOW = new Date('2026-12-14T12:00:00Z')
const SINCE = new Date('2026-12-14T09:30:00Z')

describe('EmailAlertChannel', () => {
  let mailService: { sendTemplated: jest.Mock }
  let userModel: { updateOne: jest.Mock }
  // What the two atomic writes answer
  let reserved: boolean
  let summaryReserved: boolean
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
    reserved = true
    summaryReserved = true
    mailService = { sendTemplated: jest.fn().mockResolvedValue('sent') }
    userModel = {
      updateOne: jest.fn(async (_filter, update) => ({
        modifiedCount: (Array.isArray(update) ? reserved : summaryReserved)
          ? 1
          : 0,
      })),
    }
    channel = new EmailAlertChannel(mailService as any, userModel as any)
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
      wanted: expect.any(Function),
    })
    expect(formatUtc(SINCE)).toBe('14 Dec 2026, 09:30 UTC')
  })

  it('takes one email of the UTC day in one atomic write under the cap', async () => {
    await channel.offline(event())

    const [filter, update, options] = userModel.updateOne.mock.calls[0]
    expect(filter).toEqual({
      _id: userId,
      $or: [
        { 'deviceAlertEmails.day': { $exists: false } },
        { 'deviceAlertEmails.day': { $lt: '2026-12-14' } },
        {
          'deviceAlertEmails.day': '2026-12-14',
          'deviceAlertEmails.count': { $lt: 2 },
        },
      ],
    })
    expect(Array.isArray(update)).toBe(true)
    expect(options).toEqual({ updatePipeline: true, timestamps: false })
    expect(utcDay(NOW)).toBe('2026-12-14')
  })

  it('checks the preferences again at send time', async () => {
    await channel.offline(event())

    const { wanted } = mailService.sendTemplated.mock.calls[0][0]
    expect(wanted({ emailPreferences: { productEmails: false } })).toBe(false)
    expect(
      wanted({ notificationPreferences: { deviceOfflineEmail: false } }),
    ).toBe(false)
    expect(wanted({})).toBe(true)
  })

  it('throws when the email fails, so the check can try again', async () => {
    mailService.sendTemplated.mockResolvedValue('failed')

    await expect(channel.offline(event())).rejects.toThrow('O1 email failed')
  })

  it('gives the slot of the day back when the email fails', async () => {
    mailService.sendTemplated.mockResolvedValue('failed')

    await expect(channel.offline(event())).rejects.toThrow()

    expect(userModel.updateOne).toHaveBeenLastCalledWith(
      {
        _id: userId,
        'deviceAlertEmails.day': '2026-12-14',
        'deviceAlertEmails.count': { $gt: 0 },
      },
      { $inc: { 'deviceAlertEmails.count': -1 } },
      { timestamps: false },
    )
  })

  it.each([
    ['offline', OFFLINE_EMAIL],
    ['online', ONLINE_EMAIL],
  ] as const)(
    'gives the slot back without an error when the %s email is skipped',
    async (kind, key) => {
      mailService.sendTemplated.mockResolvedValue('skipped')

      await expect(channel[kind](event())).resolves.toBe('skipped')

      expect(mailService.sendTemplated).toHaveBeenCalledWith(
        expect.objectContaining({ key }),
      )
      expect(userModel.updateOne).toHaveBeenLastCalledWith(
        expect.objectContaining({ 'deviceAlertEmails.count': { $gt: 0 } }),
        { $inc: { 'deviceAlertEmails.count': -1 } },
        { timestamps: false },
      )
    },
  )

  it('gives the summary flag back without an error when it is skipped', async () => {
    reserved = false
    mailService.sendTemplated.mockResolvedValue('skipped')

    await expect(channel.offline(event())).resolves.toBe('skipped')

    expect(userModel.updateOne).toHaveBeenLastCalledWith(
      { _id: userId, 'deviceAlertEmails.day': '2026-12-14' },
      { $unset: { 'deviceAlertEmails.summary': 1 } },
      { timestamps: false },
    )
  })

  it('keeps the slot of a sent email', async () => {
    await channel.offline(event())

    expect(userModel.updateOne).toHaveBeenCalledTimes(1)
  })

  it('gives the summary of the day back when it fails', async () => {
    reserved = false
    mailService.sendTemplated.mockRejectedValue(new Error('render'))

    await expect(channel.offline(event())).rejects.toThrow('render')

    expect(userModel.updateOne).toHaveBeenLastCalledWith(
      { _id: userId, 'deviceAlertEmails.day': '2026-12-14' },
      { $unset: { 'deviceAlertEmails.summary': 1 } },
      { timestamps: false },
    )
  })

  it('sends one summary in place of alerts above the daily cap', async () => {
    reserved = false

    await channel.offline(event())

    expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
    expect(mailService.sendTemplated).toHaveBeenCalledWith(
      expect.objectContaining({
        key: SUMMARY_EMAIL,
        vars: expect.objectContaining({ alertCount: '2' }),
      }),
    )
    expect(userModel.updateOne).toHaveBeenLastCalledWith(
      {
        _id: userId,
        'deviceAlertEmails.day': '2026-12-14',
        'deviceAlertEmails.summary': { $ne: true },
      },
      { $set: { 'deviceAlertEmails.summary': true } },
      { timestamps: false },
    )
  })

  it('sends no second summary on the same day', async () => {
    reserved = false
    summaryReserved = false

    await channel.offline(event())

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
    expect(userModel.updateOne).not.toHaveBeenCalled()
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
    reserved = false

    await channel.online(event())

    expect(mailService.sendTemplated).not.toHaveBeenCalled()
  })

  describe('says what it did', () => {
    it('sent, for an email that went out', async () => {
      await expect(channel.offline(event())).resolves.toBe('sent')
      await expect(channel.online(event())).resolves.toBe('sent')
    })

    it('sent, for the summary above the cap', async () => {
      reserved = false
      await expect(channel.offline(event())).resolves.toBe('sent')
    })

    it.each([
      ['the account turned the email off', () => undefined, true],
      [
        'the summary of the day went out',
        () => {
          reserved = false
          summaryReserved = false
        },
        false,
      ],
      [
        'the email was skipped',
        () => mailService.sendTemplated.mockResolvedValue('skipped'),
        false,
      ],
    ])('skipped, when %s', async (_, given, prefsOff) => {
      given()
      const account = prefsOff
        ? {
            _id: userId,
            notificationPreferences: { deviceOfflineEmail: false },
          }
        : { _id: userId }
      await expect(channel.offline(event({ account }))).resolves.toBe('skipped')
    })
  })
})
