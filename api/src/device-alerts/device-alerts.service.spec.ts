import { Types } from 'mongoose'
import {
  DeviceAlertsService,
  OFFLINE_CHECK_BATCH,
} from './device-alerts.service'
import { PERIODIC_JOB_MIN_VERSION_CODE } from '../gateway/tasks/heartbeat-check.task'
import { DeviceAlertChannel } from './channels/device-alert-channel'

const NOW = new Date('2026-12-14T12:00:00Z')
const MINUTE_MS = 60 * 1000
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE_MS)
const FRESH_QUERY = (since: Date) => ({
  'offlineAlert.since': null,
  lastHeartbeat: { $gte: since, $lt: ago(120) },
  user: { $ne: null },
})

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
  // What the two device queries return
  let fresh: Record<string, unknown>[]
  let due: Record<string, unknown>[]

  beforeEach(() => {
    settingsDoc = {}
    fresh = [device()]
    due = []
    deviceModel = {
      find: jest.fn((filter: Record<string, unknown>) =>
        query(filter['offlineAlert.retryAt'] ? due : fresh),
      ),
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
    // Alerts started a month ago and the last run was 5 minutes ago, unless
    // a test says otherwise
    settingsModel = {
      findOne: jest.fn(() =>
        query(
          settingsDoc && {
            alertsSince: ago(30 * 24 * 60),
            lastRunAt: ago(5),
            ...settingsDoc,
          },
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
        { $set: { lastRunAt: NOW, alertsSince: NOW } },
        { upsert: true },
      )
      expect(deviceModel.find).not.toHaveBeenCalled()
    })

    it('starts alerts again after a gap between runs, and checks nothing then', async () => {
      // The API was down for 2.5 hours: no heartbeat could land
      settingsDoc = { alertsSince: ago(30 * 24 * 60), lastRunAt: ago(150) }

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ started: true, alerted: 0 })
      expect(settingsModel.updateOne).toHaveBeenCalledWith(
        { key: 'default' },
        { $set: { lastRunAt: NOW, alertsSince: NOW } },
        { upsert: true },
      )
      expect(deviceModel.find).not.toHaveBeenCalled()
      expect(email.offline).not.toHaveBeenCalled()
    })

    it('treats a missing last run as a gap', async () => {
      settingsDoc = { alertsSince: ago(600), lastRunAt: undefined }

      await expect(service.checkOffline(NOW)).resolves.toMatchObject({
        started: true,
      })
      expect(deviceModel.find).not.toHaveBeenCalled()
    })

    it('alerts only devices that reported after a restart', async () => {
      // Restarted 130 minutes ago
      settingsDoc = { alertsSince: ago(130) }
      fresh = [device({ lastHeartbeat: ago(131) })]

      expect(await service.checkOffline(NOW)).toMatchObject({
        alerted: 0,
        skipped: { 'silent-too-long': 1 },
      })
      expect(deviceModel.find).toHaveBeenCalledWith(FRESH_QUERY(ago(130)))

      // Beat once after the restart, then quiet for more than 120 minutes
      fresh = [device({ lastHeartbeat: ago(125) })]
      expect((await service.checkOffline(NOW)).alerted).toBe(1)
    })

    it('records the run and goes on after a short gap', async () => {
      settingsDoc = { lastRunAt: ago(14) }

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ started: false, alerted: 1 })
      expect(settingsModel.updateOne).toHaveBeenCalledWith(
        { key: 'default' },
        { $set: { lastRunAt: NOW } },
        { upsert: true },
      )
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

      expect(deviceModel.find).toHaveBeenCalledWith(FRESH_QUERY(ago(600)))
    })

    it('never alerts a device offline since before alertsSince', async () => {
      settingsDoc = { alertsSince: ago(600) }
      fresh = [device({ lastHeartbeat: ago(601) })]

      const summary = await service.checkOffline(NOW)

      expect(summary.alerted).toBe(0)
      expect(email.offline).not.toHaveBeenCalled()
    })

    it('alerts a device that went offline after alertsSince', async () => {
      settingsDoc = { alertsSince: ago(600) }
      fresh = [device({ lastHeartbeat: ago(599) })]

      const summary = await service.checkOffline(NOW)

      expect(summary.alerted).toBe(1)
      expect(email.offline).toHaveBeenCalled()
    })

    it('reads only devices without an episode, silent inside the window', async () => {
      await service.checkOffline(NOW)

      expect(deviceModel.find).toHaveBeenCalledWith(
        FRESH_QUERY(ago(7 * 24 * 60)),
      )
      const q = deviceModel.find.mock.results[1].value
      expect(q.sort).toHaveBeenCalledWith({ lastHeartbeat: 1 })
      expect(q.limit).toHaveBeenCalledWith(OFFLINE_CHECK_BATCH)
    })

    it('reads repeat episodes whose wait is over', async () => {
      await service.checkOffline(NOW)

      expect(deviceModel.find).toHaveBeenCalledWith({
        'offlineAlert.retryAt': { $lte: NOW },
        user: { $ne: null },
      })
      const q = deviceModel.find.mock.results[0].value
      expect(q.sort).toHaveBeenCalledWith({ 'offlineAlert.retryAt': 1 })
      expect(q.limit).toHaveBeenCalledWith(OFFLINE_CHECK_BATCH)
    })

    it('waits for the job period of a device that reports less often', async () => {
      const slow = {
        appVersionCode: PERIODIC_JOB_MIN_VERSION_CODE,
        configOverrides: { periodicJobMinutes: 180 },
      }
      // Its limit is 180 + 15 minutes, past the 120 of the setting
      fresh = [device({ ...slow, lastHeartbeat: ago(150) })]

      let summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ alerted: 0, waiting: 1, skipped: {} })
      expect(deviceModel.updateOne).not.toHaveBeenCalled()

      fresh = [device({ ...slow, lastHeartbeat: ago(200) })]
      summary = await service.checkOffline(NOW)

      expect(summary.alerted).toBe(1)
      expect(email.offline).toHaveBeenCalledTimes(1)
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
      fresh = [device({ offlineAlertsEnabled: false })]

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

    it('sends no new alert inside the repeat window, and holds when to retry', async () => {
      fresh = [device({ offlineAlertNotifiedAt: ago(200) })]

      const summary = await service.checkOffline(NOW)

      expect(summary.skipped).toEqual({ repeat: 1 })
      expect(email.offline).not.toHaveBeenCalled()
      // The episode opens, so the device leaves the query until it is back
      // or the window of the last alert ends (200 minutes ago + 360)
      expect(deviceModel.updateOne.mock.calls[0][1].$set.offlineAlert).toEqual({
        since: ago(180),
        skipped: 'repeat',
        retryAt: ago(-160),
      })
    })

    it('alerts a device that died again soon after a short reconnect', async () => {
      // Alerted 300 minutes ago, back for a short time, quiet for 130 minutes
      const quiet = device({
        lastHeartbeat: ago(130),
        offlineAlertNotifiedAt: ago(300),
      })
      fresh = [quiet]

      await service.checkOffline(NOW)

      const episode = deviceModel.updateOne.mock.calls[0][1].$set.offlineAlert
      expect(episode).toEqual({
        since: ago(130),
        skipped: 'repeat',
        retryAt: ago(-60),
      })
      expect(email.offline).not.toHaveBeenCalled()

      // The next run after the window: the retry query finds it
      const later = new Date(ago(-61))
      settingsDoc = { lastRunAt: ago(-56) }
      fresh = []
      due = [{ ...quiet, offlineAlert: episode }]
      deviceModel.updateOne.mockClear()

      const summary = await service.checkOffline(later)

      expect(summary.alerted).toBe(1)
      expect(deviceModel.updateOne).toHaveBeenCalledWith(
        {
          _id: deviceId,
          'offlineAlert.retryAt': ago(-60),
          lastHeartbeat: ago(130),
        },
        {
          $set: {
            offlineAlert: {
              since: ago(130),
              notifiedAt: later,
              channels: ['email', 'inApp', 'webhook'],
            },
            offlineAlertNotifiedAt: later,
          },
        },
        { timestamps: false },
      )
      expect(email.offline).toHaveBeenCalledWith(
        expect.objectContaining({ offlineSince: ago(130), occurredAt: later }),
      )
    })

    it('records why a due repeat episode still sends nothing', async () => {
      due = [
        device({
          offlineAlertsEnabled: false,
          offlineAlertNotifiedAt: ago(400),
          offlineAlert: {
            since: ago(180),
            skipped: 'repeat',
            retryAt: ago(40),
          },
        }),
      ]
      fresh = []

      const summary = await service.checkOffline(NOW)

      expect(summary.skipped).toEqual({ 'switch-off': 1 })
      expect(deviceModel.updateOne).toHaveBeenCalledWith(
        expect.objectContaining({ 'offlineAlert.retryAt': ago(40) }),
        { $set: { offlineAlert: { since: ago(180), skipped: 'switch-off' } } },
        { timestamps: false },
      )
    })

    it('warns when a full batch only holds devices that wait', async () => {
      const warn = jest
        .spyOn((service as any).logger, 'warn')
        .mockImplementation(() => undefined)
      fresh = Array.from({ length: OFFLINE_CHECK_BATCH }, () =>
        device({
          _id: new Types.ObjectId(),
          appVersionCode: PERIODIC_JOB_MIN_VERSION_CODE,
          configOverrides: { periodicJobMinutes: 180 },
          lastHeartbeat: ago(150),
        }),
      )

      const summary = await service.checkOffline(NOW)

      expect(summary.waiting).toBe(OFFLINE_CHECK_BATCH)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain(`all ${OFFLINE_CHECK_BATCH}`)
    })

    it('does not warn for a batch that is not full', async () => {
      const warn = jest.spyOn((service as any).logger, 'warn')
      fresh = [
        device({
          appVersionCode: PERIODIC_JOB_MIN_VERSION_CODE,
          configOverrides: { periodicJobMinutes: 180 },
          lastHeartbeat: ago(150),
        }),
      ]

      await service.checkOffline(NOW)

      expect(warn).not.toHaveBeenCalled()
    })

    it('skips a device whose account is gone', async () => {
      userModel.find.mockReturnValue(query([]))

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ alerted: 0, skipped: { account: 1 } })
      expect(email.offline).not.toHaveBeenCalled()
    })

    it('goes on with the other devices when one fails', async () => {
      const otherId = new Types.ObjectId()
      fresh = [device({ user: 'not-an-id' }), device({ _id: otherId })]
      deviceModel.updateOne
        .mockRejectedValueOnce(new Error('bad doc'))
        .mockResolvedValue({ modifiedCount: 1 })

      const summary = await service.checkOffline(NOW)

      expect(summary).toMatchObject({ candidates: 2, failed: 1, alerted: 1 })
      expect(userModel.find).toHaveBeenCalledWith({ _id: { $in: [userId] } })
    })

    it('alerts again once the repeat window has passed', async () => {
      fresh = [device({ offlineAlertNotifiedAt: ago(400) })]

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

  describe('episodeClosed', () => {
    // The device as the heartbeat write found it
    let previous: any
    const episode = (alert: Record<string, unknown>) => {
      previous = { ...device(), offlineAlert: { since: ago(180), ...alert } }
    }

    it('writes nothing itself: the heartbeat write closed the episode', async () => {
      episode({ notifiedAt: ago(100), channels: ['webhook'] })

      service.episodeClosed(previous, NOW)
      await flush()

      expect(deviceModel.updateOne).not.toHaveBeenCalled()
      expect(deviceModel.findOneAndUpdate).not.toHaveBeenCalled()
      expect(webhook.online).toHaveBeenCalledWith(
        expect.objectContaining({
          device: {
            _id: deviceId,
            user: userId,
            name: 'Office',
            brand: undefined,
            model: undefined,
            lastHeartbeat: NOW,
          },
        }),
      )
    })

    it('sends back online on the channels that sent the alert', async () => {
      episode({ notifiedAt: ago(100), channels: ['email', 'webhook'] })
      settingsDoc = { channels: { email: { backOnline: true } } }

      service.episodeClosed(previous, NOW)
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
      episode({ notifiedAt: ago(100), channels: ['email', 'webhook'] })
      settingsDoc = {
        channels: {
          email: { backOnline: false },
          webhook: { backOnline: false },
        },
      }

      service.episodeClosed(previous, NOW)
      await flush()

      expect(email.online).not.toHaveBeenCalled()
      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('skips a channel that did not send the alert', async () => {
      episode({ notifiedAt: ago(100), channels: ['email'] })
      settingsDoc = { channels: { email: { backOnline: true } } }

      service.episodeClosed(previous, NOW)
      await flush()

      expect(email.online).toHaveBeenCalled()
      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('sends nothing for a skipped episode', async () => {
      episode({ skipped: 'repeat' })

      service.episodeClosed(previous, NOW)
      await flush()

      expect(settingsModel.findOne).not.toHaveBeenCalled()
      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('sends nothing when alerts are off', async () => {
      episode({ notifiedAt: ago(100), channels: ['webhook'] })
      settingsDoc = { enabled: false }

      service.episodeClosed(previous, NOW)
      await flush()

      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('sends nothing to a banned account', async () => {
      episode({ notifiedAt: ago(100), channels: ['webhook'] })
      userModel.findById.mockReturnValue(query({ _id: userId, isBanned: true }))

      service.episodeClosed(previous, NOW)
      await flush()

      expect(webhook.online).not.toHaveBeenCalled()
    })

    it('never throws into the heartbeat', async () => {
      expect(() => service.episodeClosed(null, NOW)).not.toThrow()

      episode({ notifiedAt: ago(100), channels: ['webhook'] })
      webhook.online.mockRejectedValue(new Error('queue down'))
      expect(() => service.episodeClosed(previous, NOW)).not.toThrow()
      await flush()
      await flush()

      settingsModel.findOne.mockImplementation(() => {
        throw new Error('db down')
      })
      expect(() => service.episodeClosed(previous, NOW)).not.toThrow()
      await flush()
    })

    it('does not wait for the back-online messages', async () => {
      episode({ notifiedAt: ago(100), channels: ['webhook'] })
      let release: () => void = () => undefined
      settingsModel.findOne.mockReturnValue({
        lean: () => new Promise((resolve) => (release = () => resolve(null))),
      })

      service.episodeClosed(previous, NOW)

      expect(webhook.online).not.toHaveBeenCalled()
      release()
      await flush()
      await flush()
      expect(webhook.online).toHaveBeenCalled()
    })
  })
})
