import { Types } from 'mongoose'
import { AuthService } from '../auth/auth.service'
import { GatewayService } from './gateway.service'
import { InMemoryModel, Row, matches } from '../../test/in-memory-model'

jest.mock('firebase-admin', () => ({
  messaging: jest.fn().mockReturnValue({ sendEach: jest.fn() }),
}))

// Applies the $literal fields of an update pipeline, as the message cleanup writes them
class PipelineModel extends InMemoryModel {
  updateMany(filter: Row, update: Row | Row[]) {
    if (!Array.isArray(update)) return super.updateMany(filter, update)
    const rows = this.rows.filter((row) => matches(row, filter))
    for (const row of rows) {
      for (const stage of update) {
        for (const [field, value] of Object.entries(stage?.$set ?? {})) {
          if (value && typeof value === 'object' && '$literal' in (value as Row)) {
            row[field] = (value as Row).$literal
          }
        }
      }
    }
    return Promise.resolve({ matchedCount: rows.length, modifiedCount: rows.length }) as any
  }
}

// The link page turns a device off to make room for another phone. On
// in-memory collections with the real AuthService key methods.

describe('turned off on the link page', () => {
  let devices: InMemoryModel
  let apiKeys: InMemoryModel
  let sms: PipelineModel
  let auth: AuthService
  let gateway: GatewayService
  let billing: { getUserLimits: jest.Mock; notifyDeviceLimitReached: jest.Mock }
  let batchStatus: { refresh: jest.Mock }
  let userId: Types.ObjectId
  let device: Row
  let key: Row

  const signInKey = (deviceId = device._id, user = userId) =>
    apiKeys.seed({ user, source: 'device-link', linkedDevice: deviceId, revokedAt: null })
  const handMadeKey = () => apiKeys.seed({ user: userId, revokedAt: null })
  const since = new Date(Date.now() - 60_000)
  const turnOff = (from = since) =>
    gateway.turnOffForLinkPage(userId, [device._id as Types.ObjectId], from)
  const id = () => String(device._id)

  beforeEach(() => {
    devices = new InMemoryModel()
    apiKeys = new InMemoryModel()
    sms = new PipelineModel()
    userId = new Types.ObjectId()
    device = devices.seed({
      user: userId,
      enabled: true,
      fcmToken: 'push',
      ownerInstallId: 'install-a',
      brand: 'Google',
      model: 'Pixel 8',
    })
    key = signInKey()
    device.apiKey = key._id
    billing = {
      getUserLimits: jest.fn().mockResolvedValue({ deviceLimit: -1 }),
      notifyDeviceLimitReached: jest.fn().mockResolvedValue(undefined),
    }
    batchStatus = { refresh: jest.fn() }
    const none = {} as any
    auth = new AuthService(
      none,
      { refreshQuietly: jest.fn() } as any,
      none,
      apiKeys as any,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      devices as any,
      none,
    )
    gateway = new GatewayService(
      devices as any,
      none,
      sms as any,
      none,
      none,
      auth,
      none,
      billing as any,
      none,
      none,
      { refreshQuietly: jest.fn() } as any,
      batchStatus as any,
      none,
    )
  })

  it('revokes the sign-in keys, turns the device off and answers its name', async () => {
    const waiting = sms.seed({ device: device._id, status: 'pending' })
    expect(await turnOff()).toEqual(['Google Pixel 8'])
    expect(key.revokedAt).toBeInstanceOf(Date)
    expect(device).toMatchObject({
      enabled: false,
      turnedOffBy: 'link-page',
      turnedOffKeyId: key._id,
      turnedOffInstallId: 'install-a',
    })
    expect(device.fcmToken).toBeUndefined()
    expect(waiting.status).toBe('failed')
  })

  it('keeps a hand-made key, and still revokes a sign-in key the device also has', async () => {
    const own = handMadeKey()
    device.apiKey = own._id
    await turnOff()
    expect(own.revokedAt).toBeNull()
    expect(key.revokedAt).toBeInstanceOf(Date)
    expect(device.enabled).toBe(false)
    expect(device.turnedOffKeyId).toBeUndefined()
  })

  it('finishes a run that stopped after the first write', async () => {
    key.revokedAt = new Date()
    device.enabled = false
    device.turnedOffBy = 'link-page'
    device.turnedOffAt = new Date()
    device.turnedOffInstallId = 'install-a'
    const at = device.turnedOffAt
    // A sign-in that started since the first run
    const newer = signInKey()
    const waiting = sms.seed({ device: device._id, status: 'pending' })
    expect(await turnOff()).toEqual(['Google Pixel 8'])
    expect(newer.revokedAt).toBeNull()
    expect(waiting.status).toBe('failed')
    expect(device.turnedOffAt).toEqual(at)
    expect(device.turnedOffInstallId).toBe('install-a')
  })

  it.each([
    ['the user turned it off', {}],
    ['an earlier request turned it off', { turnedOffBy: 'link-page', turnedOffAt: new Date(0) }],
    ['the dashboard disconnected it', { turnedOffBy: 'dashboard-disconnect', turnedOffAt: new Date() }],
  ])('leaves a device alone that is off already: %s', async (_, fields) => {
    Object.assign(device, { enabled: false, ...fields })
    expect(await turnOff()).toEqual([])
    expect(key.revokedAt).toBeNull()
  })

  it('lowers the phone id only while the device names the same key', async () => {
    device.phoneIdSource = 'sign-in'
    await turnOff()
    expect(device.phoneIdSource).toBe('heartbeat')

    Object.assign(device, { enabled: true, phoneIdSource: 'sign-in' })
    delete device.turnedOffBy
    // A newer sign-in completes while the messages are cleaned up
    batchStatus.refresh.mockImplementation(async () => {
      device.apiKey = signInKey()._id
    })
    sms.seed({ device: device._id, status: 'pending', smsBatch: new Types.ObjectId() })
    await turnOff()
    expect(device.phoneIdSource).toBe('sign-in')
  })

  it('leaves a device of another account alone', async () => {
    device.user = new Types.ObjectId()
    expect(await turnOff()).toEqual([])
    expect(device.enabled).toBe(true)
    expect(key.revokedAt).toBeNull()
  })

  describe('a phone with a hand-made key, after that', () => {
    let own: Row
    beforeEach(async () => {
      own = handMadeKey()
      device.apiKey = own._id
      await turnOff()
    })
    const app = { requestKeyId: () => own._id, phone: { installId: 'install-a' } }

    describe('asks for messages', () => {
      let take: jest.SpyInstance
      const ask = {
        claim: () => gateway.claimMessages(id(), { installId: 'install-a' } as any, app.phone as any),
        recovery: () => gateway.claimPendingMessages(id(), app.phone as any),
      }
      beforeEach(() => {
        Object.assign(device, {
          pullInfo: { pullCapable: true },
          appVersionCode: 99,
          configOverrides: { pullEnabled: true, recoveryPollEnabled: true },
        })
        take = jest.spyOn(gateway as any, 'takeClaimableMessages').mockResolvedValue([{ smsId: 's' }])
        jest.spyOn(console, 'log').mockImplementation(() => undefined)
      })
      afterEach(() => jest.restoreAllMocks())

      it.each(['claim', 'recovery'] as const)('gets none (%s)', async (route) => {
        const answer: any = await ask[route]()
        expect(answer.data ?? answer).toEqual([])
        expect(take).not.toHaveBeenCalled()
      })

      // Shows that only the record stops the two above
      it.each(['claim', 'recovery'] as const)('gets them without the record (%s)', async (route) => {
        delete device.turnedOffBy
        const answer: any = await ask[route]()
        expect(answer.data ?? answer).toHaveLength(1)
      })
    })

    it('does not turn itself on when it reports its push address', async () => {
      await gateway.updateDevice(id(), { fcmToken: 'new' } as any, {
        requestKeyId: app.requestKeyId() as any,
        phone: app.phone,
      })
      expect(device.enabled).toBe(false)
      expect(device.turnedOffBy).toBe('link-page')
    })

    it('takes no push address from another install', async () => {
      await gateway.updateDevice(id(), { fcmToken: 'other' } as any, {
        requestKeyId: app.requestKeyId() as any,
        phone: { installId: 'install-b' },
      })
      expect(device.fcmToken).toBeUndefined()
      expect(device.enabled).toBe(false)
      expect(device.turnedOffBy).toBe('link-page')
    })

    it('keeps the record when the switch in the app goes off, and loses it when it goes on', async () => {
      await gateway.updateDevice(id(), { enabled: false } as any)
      expect(device.turnedOffBy).toBe('link-page')
      await gateway.updateDevice(id(), { enabled: true } as any)
      expect(device.enabled).toBe(true)
      expect(device.turnedOffBy).toBeUndefined()
    })

    it('gets a 200 for an SMS received later, which is not stored', async () => {
      const answer = await gateway.receiveSMS(id(), {
        sender: '+15550100', message: 'hi', receivedAtInMillis: Date.now() + 1000,
      } as any)
      expect(answer).toEqual({ ignored: true, reason: 'device-turned-off' })
      expect(sms.rows).toHaveLength(0)
    })

    it.each([
      ['received before the turn-off', -60_000, {}],
      ['after it is on again', 1000, { enabled: true }],
      ['off for another reason', 1000, { turnedOffBy: undefined }],
    ])('handles an SMS as usual: %s', async (_, shift, fields) => {
      Object.assign(device, fields)
      const at = Date.now() + shift
      // The next step of the usual path needs billing, which this test has not
      const answer = await gateway
        .receiveSMS(id(), { sender: '+15550100', message: 'hi', receivedAtInMillis: at } as any)
        .catch(() => 'went on')
      expect(answer).toBe('went on')
    })
  })
})
