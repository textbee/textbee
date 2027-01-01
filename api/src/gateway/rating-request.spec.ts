import { Types } from 'mongoose'
import { setPlatformValues } from './app-settings'
import { RatingDevice, RatingRequestService, deviceMayAsk } from './rating-request'

const now = new Date('2027-02-01T12:00:00Z')
const DAY = 86_400_000
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY)

const device = (over: Partial<RatingDevice> = {}): RatingDevice => ({
  _id: new Types.ObjectId(),
  user: new Types.ObjectId(),
  enabled: true,
  createdAt: daysAgo(30),
  appPackage: 'app.textbee',
  installSource: 'play_store',
  ...over,
})

beforeEach(() => setPlatformValues({ ratingRequestEnabled: true }))
afterEach(() => setPlatformValues({}))

describe('deviceMayAsk', () => {
  it('says yes to a device that fits', () => {
    expect(deviceMayAsk(device(), now)).toBe(true)
  })

  it('is off on a server that sets nothing', () => {
    setPlatformValues({})
    expect(deviceMayAsk(device(), now)).toBe(false)
  })

  it('can be on for one device only, and off for one', () => {
    expect(deviceMayAsk(device({ configOverrides: { ratingRequestEnabled: false } }), now)).toBe(false)
    setPlatformValues({})
    expect(deviceMayAsk(device({ configOverrides: { ratingRequestEnabled: true } }), now)).toBe(true)
  })

  it.each<[string, Partial<RatingDevice>]>([
    ['the website file of the same app', { installSource: 'apk' }],
    ['another store', { installSource: 'other_store' }],
    ['no known source', { installSource: undefined }],
    ['the old app', { appPackage: 'com.vernu.sms' }],
    ['an app that names no package', { appPackage: null }],
    ['an app someone built under another package', { appPackage: 'com.example.gateway' }],
    ['a device that is off', { enabled: false }],
    ['a device connected 6 days ago', { createdAt: daysAgo(6.9) }],
    ['a device moved to this app 6 days ago', { replacedInstallAt: daysAgo(6) }],
    ['a device with no date', { createdAt: undefined }],
  ])('says no to %s', (_name, over) => {
    expect(deviceMayAsk(device(over), now)).toBe(false)
  })

  it('counts the days from the first report of this app, not of the old one', () => {
    const moved = (days: number) =>
      device({
        createdAt: daysAgo(400),
        appVersionHistory: [
          { firstSeenAt: daysAgo(300) },
          { appPackage: 'app.textbee', firstSeenAt: daysAgo(days) },
          { appPackage: 'app.textbee', firstSeenAt: daysAgo(1) },
        ],
      })
    expect(deviceMayAsk(moved(6), now)).toBe(false)
    expect(deviceMayAsk(moved(8), now)).toBe(true)
  })

  it('counts the days from the setting', () => {
    expect(deviceMayAsk(device({ createdAt: daysAgo(7) }), now)).toBe(true)
    const today = { createdAt: now, configOverrides: { ratingMinConnectedDays: 0 } }
    expect(deviceMayAsk(device(today), now)).toBe(true)
  })
})

describe('RatingRequestService', () => {
  const setup = (
    row: RatingDevice | null,
    facts: { delivered?: number; failed?: boolean; askedLately?: boolean; lostClaim?: boolean } = {},
  ) => {
    const devices = {
      findById: jest.fn(() => ({ lean: async () => row })),
      updateOne: jest.fn().mockResolvedValue({}),
    }
    const sms = {
      exists: jest.fn().mockResolvedValue(facts.failed ? { _id: 1 } : null),
      countDocuments: jest.fn(async (_filter, { limit }) => Math.min(facts.delivered ?? 500, limit)),
    }
    const users = {
      exists: jest.fn().mockResolvedValue(facts.askedLately ? null : { _id: 1 }),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: facts.lostClaim ? 0 : 1 }),
    }
    const service = new RatingRequestService(devices as any, sms as any, users as any)
    const ask = (signIn = false, installId = 'new-install') =>
      service.mayAsk('507f1f77bcf86cd799439011', { installId }, signIn, now)
    return { devices, sms, users, ask }
  }

  it('says yes once all rules hold, and records it on the user and the device', async () => {
    const row = device()
    const { ask, users, devices, sms } = setup(row, { delivered: 20 })
    await expect(ask()).resolves.toBe(true)
    expect(users.updateOne).toHaveBeenCalledWith(
      {
        _id: row.user,
        $or: [{ ratingAskedAt: null }, { ratingAskedAt: { $lte: daysAgo(90) } }],
      },
      { $set: { ratingAskedAt: now } },
    )
    expect(devices.updateOne).toHaveBeenCalledWith({ _id: row._id }, { $set: { ratingAskedAt: now } })
    expect(sms.exists).toHaveBeenCalledWith({
      device: row._id,
      status: 'failed',
      requestedAt: { $gte: daysAgo(30) },
      $or: [{ failedAt: { $gte: daysAgo(1) } }, { requestedAt: { $gte: daysAgo(1) } }],
    })
    expect(sms.countDocuments).toHaveBeenCalledWith(
      { device: row._id, status: 'delivered' },
      { limit: 20 },
    )
    // installSource and the other hidden fields are only read when they are named
    expect(devices.findById).toHaveBeenCalledWith('507f1f77bcf86cd799439011', {
      user: 1,
      enabled: 1,
      createdAt: 1,
      configOverrides: 1,
      appPackage: 1,
      installSource: 1,
      'appVersionHistory.appPackage': 1,
      'appVersionHistory.firstSeenAt': 1,
      replacedInstallAt: 1,
      replacingInstallId: 1,
    })
  })

  it.each([
    ['19 delivered messages', { delivered: 19 }],
    ['a message that failed today', { failed: true }],
    ['a user asked lately', { askedLately: true }],
    ['a second phone that asks at the same moment', { lostClaim: true }],
  ])('says no to %s, and records nothing', async (_name, facts) => {
    const { ask, devices, users } = setup(device(), facts)
    await expect(ask()).resolves.toBe(false)
    expect(devices.updateOne).not.toHaveBeenCalled()
    expect(users.updateOne).toHaveBeenCalledTimes('lostClaim' in facts ? 1 : 0)
  })

  it('reads no messages and no user for a device that cannot ask', async () => {
    const { ask, sms, users } = setup(device({ installSource: 'apk' }))
    await expect(ask()).resolves.toBe(false)
    expect(users.exists).not.toHaveBeenCalled()
    expect(sms.exists).not.toHaveBeenCalled()
  })

  it('does not count messages when none are needed', async () => {
    const { ask, sms } = setup(device({ configOverrides: { ratingMinDelivered: 0 } }), { delivered: 0 })
    await expect(ask()).resolves.toBe(true)
    expect(sms.countDocuments).not.toHaveBeenCalled()
  })

  it('says no to an install that another one replaced', async () => {
    const moved = device({ replacedInstallAt: daysAgo(8), replacingInstallId: 'new-install' })
    await expect(setup(moved).ask(false, 'old-install')).resolves.toBe(false)
    await expect(setup(moved).ask()).resolves.toBe(true)
  })

  it('still says yes when the note on the device cannot be written', async () => {
    const { ask, devices } = setup(device())
    devices.updateOne.mockRejectedValue(new Error('down'))
    await expect(ask()).resolves.toBe(true)
  })

  it('says no to a device that is gone', async () => {
    await expect(setup(null).ask()).resolves.toBe(false)
  })
})
