import { Types } from 'mongoose'
import {
  DeviceAlertsService,
  OFFLINE_CHECK_BATCH,
} from './device-alerts.service'
import { DeviceAlertChannel } from './channels/device-alert-channel'

const NOW = new Date('2026-12-14T12:00:00Z')
const MINUTE_MS = 60 * 1000
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE_MS)

// A mongoose query: every builder returns itself, lean() gives the result
const query = (result: unknown) => {
  const q: any = {}
  for (const name of ['sort', 'limit', 'select', 'populate']) {
    q[name] = jest.fn(() => q)
  }
  q.lean = jest.fn(() => Promise.resolve(result))
  return q
}

const flush = () => new Promise((resolve) => setImmediate(resolve))

const userId = new Types.ObjectId()
const deviceId = new Types.ObjectId()

const device = (over: Record<string, unknown> = {}) => ({
  _id: deviceId,
  user: userId,
  name: 'Office',
  enabled: true,
  appVersionCode: 20,
  lastHeartbeat: ago(180),
  ...over,
})

const channel = (
  key: string,
  withOnline = true,
): jest.Mocked<DeviceAlertChannel> => ({
  key,
  defaults: { enabled: true, backOnline: true },
  offline: jest.fn().mockResolvedValue(undefined),
  ...(withOnline && { online: jest.fn().mockResolvedValue(undefined) }),
})

describe('DeviceAlertsService', () => {
  let deviceModel: any
  let userModel: any
  let subscriptionModel: any
  let settingsModel: any
  let email: jest.Mocked<DeviceAlertChannel>
  let inApp: jest.Mocked<DeviceAlertChannel>
  let webhook: jest.Mocked<DeviceAlertChannel>
  let service: DeviceAlertsService
  let settingsDoc: Record<string, unknown> | null

  beforeEach(() => {
    settingsDoc = {}
    deviceModel = {
      find: jest.fn(() => query([device()])),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      findOneAndUpdate: jest.fn(() => query(null)),
    }
    userModel = {
      find: jest.fn(() => query([{ _id: userId, email: 'owner@example.com' }])),
      findById: jest.fn(() =>
        query({ _id: userId, email: 'owner@example.com' }),
      ),
    }
    subscriptionModel = { find: jest.fn(() => query([])) }
    // Alerts started a month ago unless a test says otherwise
    settingsModel = {
      findOne: jest.fn(() =>
        query(
          settingsDoc && { alertsSince: ago(30 * 24 * 60), ...settingsDoc },
        ),
      ),
      updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    }
    email = channel('email')
    inApp = channel('inApp', false)
    webhook = channel('webhook')
    service = new DeviceAlertsService(
      deviceModel,
      userModel,
      subscriptionModel,
      settingsModel,
      [email, inApp, webhook],
    )
  })

  describe('checkOffline', () => {
    it('does not query devices when alerts are off', async () => {
      settingsDoc = { enabled: false }

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ enabled: false, candidates: 0 })
      expect(deviceModel.find).not.toHaveBeenCalled()
    })

    it('starts alerts on the first run and checks nothing then', async () => {
      settingsDoc = null

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ started: true, candidates: 0 })
      expect(settingsModel.updateOne).toHaveBeenCalledWith(
        { key: 'default' },
        { $set: { alertsSince: NOW } },
        { upsert: true },
      )
      expect(deviceModel.find).not.toHaveBeenCalled()
    })

    it('does not start alerts while they are off', async () => {
      settingsDoc = null
      settingsModel.findOne.mockReturnValue(query({ enabled: false }))

      await service.checkOffline(NOW)

      expect(settingsModel.updateOne).not.toHaveBeenCalled()
    })

    it('reads only devices that reported after alerts started', async () => {
      settingsDoc = { alertsSince: ago(600) }

      await service.checkOffline(NOW)

      expect(deviceModel.find).toHaveBeenCalledWith({
        'offlineAlert.since': null,
        lastHeartbeat: { $gte: ago(600), $lt: ago(120) },
      })
      expect(settingsModel.updateOne).not.toHaveBeenCalled()
    })

    it('never alerts a device offline since before alertsSince', async () => {
      settingsDoc = { alertsSince: ago(600) }
      deviceModel.find.mockReturnValue(
        query([device({ lastHeartbeat: ago(601) })]),
      )

      const summary = await service.checkOffline(NOW)

      expect(summary.alerted).toBe(0)
      expect(email.offline).not.toHaveBeenCalled()
    })

    it('alerts a device that went offline after alertsSince', async () => {
      settingsDoc = { alertsSince: ago(600) }
      deviceModel.find.mockReturnValue(
        query([device({ lastHeartbeat: ago(599) })]),
      )

      const summary = await service.checkOffline(NOW)

      expect(summary.alerted).toBe(1)
      expect(email.offline).toHaveBeenCalled()
    })

    it('reads only devices without an episode, silent inside the window', async () => {
      await service.checkOffline(NOW)

      expect(deviceModel.find).toHaveBeenCalledWith({
        'offlineAlert.since': null,
        lastHeartbeat: { $gte: ago(7 * 24 * 60), $lt: ago(120) },
      })
      const q = deviceModel.find.mock.results[0].value
      expect(q.sort).toHaveBeenCalledWith({ lastHeartbeat: 1 })
      expect(q.limit).toHaveBeenCalledWith(OFFLINE_CHECK_BATCH)
    })

    it('opens one episode and alerts every channel that is on', async () => {
      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ candidates: 1, alerted: 1, raced: 0 })
      expect(deviceModel.updateOne).toHaveBeenCalledWith(
        { _id: deviceId, 'offlineAlert.since': null, lastHeartbeat: ago(180) },
        {
          $set: {
            offlineAlert: {
              since: ago(180),
              notifiedAt: NOW,
              channels: ['email', 'inApp', 'webhook'],
            },
            offlineAlertNotifiedAt: NOW,
          },
        },
        { timestamps: false },
      )
      for (const c of [email, inApp, webhook]) {
        expect(c.offline).toHaveBeenCalledWith(
          expect.objectContaining({
            account: expect.objectContaining({ _id: userId }),
            device: expect.objectContaining({ _id: deviceId }),
            offlineSince: ago(180),
            occurredAt: NOW,
          }),
        )
      }
    })

    it('leaves out a channel that is switched off', async () => {
      settingsDoc = { channels: { email: { enabled: false } } }

      await service.checkOffline(NOW)

      expect(email.offline).not.toHaveBeenCalled()
      expect(webhook.offline).toHaveBeenCalled()
      expect(
        deviceModel.updateOne.mock.calls[0][1].$set.offlineAlert.channels,
      ).toEqual(['inApp', 'webhook'])
    })

    it('records a skipped episode for a device that is not watched', async () => {
      deviceModel.find.mockReturnValue(
        query([device({ offlineAlertsEnabled: false })]),
      )

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({
        alerted: 0,
        skipped: { 'switch-off': 1 },
      })
      expect(deviceModel.updateOne).toHaveBeenCalledWith(
        expect.anything(),
        { $set: { offlineAlert: { since: ago(180), skipped: 'switch-off' } } },
        { timestamps: false },
      )
      expect(email.offline).not.toHaveBeenCalled()
    })

    it('sends no new alert inside the repeat window', async () => {
      deviceModel.find.mockReturnValue(
        query([device({ offlineAlertNotifiedAt: ago(200) })]),
      )

      const summary = await service.checkOffline(NOW)

      expect(summary.skipped).toEqual({ repeat: 1 })
      expect(email.offline).not.toHaveBeenCalled()
      // The episode opens, so the device leaves the query until it is back
      expect(deviceModel.updateOne.mock.calls[0][1].$set.offlineAlert).toEqual({
        since: ago(180),
        skipped: 'repeat',
      })
    })

    it('alerts again once the repeat window has passed', async () => {
      deviceModel.find.mockReturnValue(
        query([device({ offlineAlertNotifiedAt: ago(400) })]),
      )

      const summary = await service.checkOffline(NOW)

      expect(summary.alerted).toBe(1)
      expect(email.offline).toHaveBeenCalled()
    })

    it('sends nothing when a heartbeat came in after the read', async () => {
      deviceModel.updateOne.mockResolvedValue({ modifiedCount: 0 })

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ alerted: 0, raced: 1 })
      expect(email.offline).not.toHaveBeenCalled()
    })

    it('keeps sending on the other channels when one fails', async () => {
      email.offline.mockRejectedValue(new Error('mail down'))

      await expect(service.checkOffline(NOW)).resolves.toMatchObject({
        alerted: 1,
      })
      expect(webhook.offline).toHaveBeenCalled()
    })

    it('reads plans only when the settings name some', async () => {
      await service.checkOffline(NOW)
      expect(subscriptionModel.find).not.toHaveBeenCalled()

      settingsDoc = { plans: ['pro'] }
      subscriptionModel.find.mockReturnValue(
        query([{ user: userId, plan: { name: 'pro' } }]),
      )
      const summary = await service.checkOffline(NOW)
      expect(subscriptionModel.find).toHaveBeenCalledWith({
        user: { $in: [userId] },
        isActive: true,
      })
      expect(summary.alerted).toBe(1)
    })

    it('skips an account whose plan is not listed', async () => {
      settingsDoc = { plans: ['pro'] }

      const summary = await service.checkOffline(NOW)

      expect(summary.skipped).toEqual({ plan: 1 })
    })
  })

  describe('closeEpisode', () => {
    const episode = (alert: Record<string, unknown>) =>
      query({ ...device(), offlineAlert: { since: ago(180), ...alert } })

    it('clears the episode with one conditional update', async () => {
      await service.closeEpisode(deviceId, NOW)

      expect(deviceModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: deviceId, offlineAlert: { $exists: true } },
        { $unset: { offlineAlert: 1 } },
        expect.objectContaining({ timestamps: false }),
      )
    })

    it('sends back online on the channels that sent the alert', async () => {
      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ notifiedAt: ago(100), channels: ['email', 'webhook'] }),
      )
      settingsDoc = { channels: { email: { backOnline: true } } }

      await service.closeEpisode(deviceId, NOW)
      await flush()

      for (const c of [email, webhook]) {
        expect(c.online).toHaveBeenCalledWith(
          expect.objectContaining({
            offlineSince: ago(180),
            occurredAt: NOW,
            device: expect.objectContaining({ lastHeartbeat: NOW }),
          }),
        )
      }
    })

    it('skips a channel whose back-online switch is off', async () => {
      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ notifiedAt: ago(100), channels: ['email', 'webhook'] }),
      )
      settingsDoc = {
        channels: {
          email: { backOnline: false },
          webhook: { backOnline: false },
        },
      }

      await service.closeEpisode(deviceId, NOW)
      await flush()

      expect(email.online).not.toHaveBeenCalled()
      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('skips a channel that did not send the alert', async () => {
      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ notifiedAt: ago(100), channels: ['email'] }),
      )
      settingsDoc = { channels: { email: { backOnline: true } } }

      await service.closeEpisode(deviceId, NOW)
      await flush()

      expect(email.online).toHaveBeenCalled()
      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('sends nothing for a skipped episode', async () => {
      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ skipped: 'repeat' }),
      )

      await service.closeEpisode(deviceId, NOW)
      await flush()

      expect(settingsModel.findOne).not.toHaveBeenCalled()
      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('sends nothing when alerts are off', async () => {
      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ notifiedAt: ago(100), channels: ['webhook'] }),
      )
      settingsDoc = { enabled: false }

      await service.closeEpisode(deviceId, NOW)
      await flush()

      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('sends nothing to a banned account', async () => {
      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ notifiedAt: ago(100), channels: ['webhook'] }),
      )
      userModel.findById.mockReturnValue(query({ _id: userId, isBanned: true }))

      await service.closeEpisode(deviceId, NOW)
      await flush()

      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('never throws into the heartbeat', async () => {
      deviceModel.findOneAndUpdate.mockImplementation(() => {
        throw new Error('db down')
      })
      await expect(service.closeEpisode(deviceId, NOW)).resolves.toBeUndefined()

      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ notifiedAt: ago(100), channels: ['webhook'] }),
      )
      webhook.online.mockRejectedValue(new Error('queue down'))
      await expect(service.closeEpisode(deviceId, NOW)).resolves.toBeUndefined()
      await flush()
    })

    it('does not wait for the back-online messages', async () => {
      deviceModel.findOneAndUpdate.mockReturnValue(
        episode({ notifiedAt: ago(100), channels: ['webhook'] }),
      )
      let release: () => void = () => undefined
      settingsModel.findOne.mockReturnValue({
        lean: () => new Promise((resolve) => (release = () => resolve(null))),
      })

      await service.closeEpisode(deviceId, NOW)

      expect(webhook.online).not.toHaveBeenCalled()
      release()
      await flush()
      await flush()
      expect(webhook.online).toHaveBeenCalled()
    })
  })
})
