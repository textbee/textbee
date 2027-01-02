import { Types } from 'mongoose'
import * as firebaseAdmin from 'firebase-admin'
import * as pushSwitch from '../common/push-switch'
import { NestedModel } from '../../test/nested-model'
import { Row } from '../../test/in-memory-model'
import { GatewayService } from './gateway.service'
import { BulkWaveControl } from './bulk-jobs/bulk-wave-control'
import { SmsQueueProcessor } from './queue/sms-queue.processor'
import { decideStatusReport } from './status-report-decision'
import { setPlatformValues, validNotice } from './app-settings'
import { MOVE_NOTICE_ID } from './device-move'
import { MOVED_NOTICE, REFUSED_NOTICE } from './replaced-install'
import { SmsStatusUpdateTask } from './tasks/sms-status-update.task'

jest.mock('firebase-admin', () => ({
  messaging: jest.fn().mockReturnValue({ sendEach: jest.fn() }),
}))

// Devices without push, from registration to the claim that hands out their
// messages: the real service, queue processor and status sweep on one store.

const HOUR = 60 * 60 * 1000
const INSTALL = 'install-a'

describe('devices without push', () => {
  const originalEnv = { ...process.env }
  const sendEach = firebaseAdmin.messaging().sendEach as jest.Mock
  let devices: NestedModel
  let sms: NestedModel
  let batches: NestedModel
  let bulkJobs: NestedModel
  let queue: any
  let users: { markMilestone: jest.Mock }
  let webhooks: { deliverNotification: jest.Mock }
  let billing: any
  let gateway: GatewayService
  let processor: SmsQueueProcessor
  let sweep: SmsStatusUpdateTask
  let device: Row
  const userId = new Types.ObjectId()
  const user = { _id: userId } as any
  const batchStatus = {
    refresh: jest.fn(),
    retryFailed: jest.fn(),
    recomputeStaleProcessing: jest.fn(),
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
    process.env = { ...originalEnv }
    for (const key of [
      'RECOVERABLE_PUSH_FAILURES_ENABLED',
      'SMS_FINAL_FAILURE_ENABLED',
      'PULL_ENABLED',
      'RECOVERY_POLL_ENABLED',
      'FCM_SEND_SKIP_DEVICE_IDS',
      'FCM_SEND_SKIP_USER_IDS',
    ]) {
      delete process.env[key]
    }
    devices = new NestedModel()
    sms = new NestedModel()
    batches = new NestedModel()
    bulkJobs = new NestedModel()
    queue = { isQueueEnabled: () => false, dispatchWaveSize: () => 1 }
    users = { markMilestone: jest.fn().mockResolvedValue(true) }
    webhooks = { deliverNotification: jest.fn().mockResolvedValue(undefined) }
    billing = {
      canPerformAction: jest.fn().mockResolvedValue(undefined),
      getUserLimits: jest.fn().mockResolvedValue({ deviceLimit: -1 }),
      notifyDeviceLimitReached: jest.fn().mockResolvedValue(undefined),
    }
    sendEach.mockImplementation(async (messages: any[]) => ({
      successCount: messages.length,
      failureCount: 0,
      responses: messages.map(() => ({ success: true, messageId: 'fcm' })),
    }))
    const none = {} as any
    gateway = new GatewayService(
      devices as any,
      none,
      sms as any,
      batches as any,
      none,
      none,
      webhooks as any,
      billing,
      queue,
      users as any,
      { refreshQuietly: jest.fn() } as any,
      batchStatus as any,
      none,
      undefined,
      undefined,
      bulkJobs as any,
    )
    processor = new SmsQueueProcessor(
      devices as any,
      sms as any,
      webhooks as any,
      users as any,
      batchStatus as any,
    )
    sweep = new SmsStatusUpdateTask(
      sms as any,
      batches as any,
      batchStatus as any,
      webhooks as any,
    )
    device = devices.seed({
      user: userId,
      enabled: true,
      sentSMSCount: 0,
      appVersionCode: 27,
      pullInfo: { pullCapable: true },
      ownerInstallId: INSTALL,
      // A call without a token stored it
      pushInfo: { checkedAt: new Date() },
    })
  })

  afterEach(() => {
    process.env = { ...originalEnv }
    jest.restoreAllMocks()
  })

  const message = (over: Row = {}) => {
    const { metadata, ...rest } = over
    return sms.seed({
      user: userId,
      device: device._id,
      smsBatch: new Types.ObjectId(),
      type: 'SENT',
      message: 'hi',
      recipient: '+15555550123',
      status: 'pending',
      requestedAt: new Date(),
      metadata: { appVersionCode: 27, ...metadata },
      ...rest,
    })
  }
  const run = (rows: Row[], data: Row = {}) =>
    processor.handleSendSms({
      id: 1,
      data: {
        deviceId: String(device._id),
        smsBatchId: String(rows[0].smsBatch),
        fcmMessages: rows.map((row) => ({
          token: 'old-token',
          data: { smsData: JSON.stringify({ smsId: String(row._id) }) },
        })),
        ...data,
      },
    } as any)
  const claim = async (installId = INSTALL, claimId?: string) => {
    // Past the cooldown of the last claim
    delete device.lastClaimAt
    const reply = await gateway.claimMessages(String(device._id), {
      installId,
      claimId,
    } as any)
    return { ...reply, ids: reply.data.map((entry) => entry.smsId) }
  }
  const heartbeat = (input: Row) =>
    gateway.heartbeat(
      String(device._id),
      { installId: INSTALL, pullCapable: true, ...input } as any,
      undefined,
      { installId: INSTALL },
    )

  describe('registration', () => {
    const register = (input: Row, phone: Row = { installId: INSTALL }) =>
      gateway.registerDevice(
        {
          brand: 'Google',
          model: 'New',
          buildId: 'b',
          appVersionCode: 27,
          ...input,
        } as any,
        user,
        new Types.ObjectId(),
        phone,
      )
    const noPush = {
      pushUnavailable: true,
      playServicesStatus: 1,
      pushTokenError: 'SERVICE_MISSING',
      pullCapable: true,
      installId: INSTALL,
    }

    it('stores the facts and the owner, and the raw fields nowhere else', async () => {
      const created = await register(noPush)
      expect(created).toMatchObject({
        pushInfo: { playServicesStatus: 1, tokenError: 'SERVICE_MISSING' },
        pullInfo: { pullCapable: true },
        ownerInstallId: INSTALL,
      })
      for (const field of Object.keys(noPush))
        expect(created).not.toHaveProperty(field)
    })

    it('lets the first message before the first heartbeat wait for a claim', async () => {
      const created = await register(noPush)
      device = devices.rows.find(
        (row) => String(row._id) === String(created._id),
      )!
      const row = message()
      await run([row])
      expect(row).toMatchObject({
        status: 'pending',
        metadata: { transport: 'pull' },
      })
      expect((await claim()).ids).toEqual([String(row._id)])
      expect(sendEach).not.toHaveBeenCalled()
    })

    it('keeps an old build as it was', async () => {
      const created = await register({ fcmToken: 't', appVersionCode: 18 })
      expect(created.fcmToken).toBe('t')
      expect(created).not.toHaveProperty('pushInfo')
      expect(created).not.toHaveProperty('pullInfo')
    })
  })

  describe('update', () => {
    const update = (input: Row, options: Row = {}) =>
      gateway.updateDevice(String(device._id), input as any, {
        phone: { installId: INSTALL },
        requestKeyId: new Types.ObjectId(),
        ...options,
      })
    const noPush = {
      pushUnavailable: true,
      playServicesStatus: 0,
      pullCapable: true,
      appVersionCode: 27,
      installId: INSTALL,
    }
    beforeEach(() => {
      Object.assign(device, {
        fcmToken: 'old',
        fcmTokenUpdatedAt: new Date(),
        fcmTokenInvalidatedAt: new Date(),
        fcmTokenInvalidReason: 'gone',
        pushInstallId: 'install-old',
        ownerInstallId: 'install-old',
      })
    })

    it('removes the token with everything stored about it, and takes the device over', async () => {
      await update({ ...noPush, fcmToken: '' })
      for (const field of [
        'fcmToken',
        'fcmTokenUpdatedAt',
        'fcmTokenInvalidatedAt',
        'fcmTokenInvalidReason',
        'pushInstallId',
        'pushUnavailable',
        'pullCapable',
      ]) {
        expect(device).not.toHaveProperty(field)
      }
      expect(device.ownerInstallId).toBe(INSTALL)
      expect(device.apiKey).toBeDefined()
    })

    describe('from the install that holds the token', () => {
      beforeEach(() => {
        device.pushInstallId = INSTALL
        delete device.fcmTokenInvalidatedAt
      })

      it.each([0, 2, 18, undefined])(
        'keeps the token at status %s and starts to count',
        async (status) => {
          await update({ ...noPush, playServicesStatus: status, fcmToken: '' })
          expect(device).toMatchObject({
            fcmToken: 'old',
            pushInstallId: INSTALL,
            // It still speaks for the device
            ownerInstallId: INSTALL,
            pushInfo: {
              unavailableSince: expect.any(Date),
              checkedAt: expect.any(Date),
            },
          })
          expect(device.apiKey).toBeDefined()
        },
      )

      it.each([1, 3, 9])(
        'removes the token at status %s',
        async (playServicesStatus) => {
          await update({ ...noPush, playServicesStatus })
          expect(device).not.toHaveProperty('fcmToken')
          expect(device.pushInfo).not.toHaveProperty('unavailableSince')
        },
      )
    })

    it('reconnects a device whose own install stores a token after the read', async () => {
      Object.assign(device, {
        enabled: false,
        turnedOffBy: 'dashboard-disconnect',
        turnedOffAt: new Date(),
        turnedOffInstallId: INSTALL,
        pushInstallId: INSTALL,
        ownerInstallId: INSTALL,
      })
      delete device.fcmTokenInvalidatedAt
      const read = devices.findById
      jest.spyOn(devices, 'findById').mockImplementationOnce((id) =>
        read(id).then((row: Row) => {
          device.fcmToken = 'newer'
          return row
        }),
      )
      await update({
        ...noPush,
        playServicesStatus: undefined,
        pushTokenError: 'PUSH_NOT_IN_BUILD',
      })
      expect(device.enabled).toBe(true)
      expect(device).not.toHaveProperty('turnedOffBy')
      // As for any phone that cannot have push: its next heartbeat brings it again
      await heartbeat({ fcmToken: 'newer' })
      expect(device).toMatchObject({ fcmToken: 'newer', pushInstallId: INSTALL })
    })

    it('forgets no answer about claiming on a server with push', async () => {
      device.pullInfo = { pullCapable: false }
      device.appVersionCode = 18
      await update({ appVersionCode: 27, fcmToken: 'new', installId: INSTALL })
      expect(device.pullInfo.pullCapable).toBe(false)
    })

    it('removes a token no install is known for', async () => {
      delete device.pushInstallId
      await update(noPush)
      expect(device).not.toHaveProperty('fcmToken')
    })

    it('removes a rejected token of its own, so the first message waits for a claim', async () => {
      device.pushInstallId = INSTALL
      await update(noPush)
      expect(device).not.toHaveProperty('fcmToken')
      const row = message()
      await run([row])
      expect(row.metadata.transport).toBe('pull')
    })

    it.each(['', null])(
      'does not poll on old reports after a call emptied the token with %p',
      async (fcmToken) => {
        delete device.fcmTokenInvalidatedAt
        device.ownerInstallId = INSTALL
        device.pushInstallId = INSTALL
        device.pushInfo = {
          checkedAt: new Date(),
          unavailableSince: new Date(),
        }
        await update({ fcmToken })
        expect(device.fcmToken).toBeFalsy()
        const row = message()
        await run([row])
        expect(row.errorCode).toBe('PUSH_UNAVAILABLE')
        // A new report counts again
        expect(
          (await heartbeat({ pushUnavailable: true })).config.deliveryMode,
        ).toBe('poll')
      },
    )

    it('keeps the token and the push facts for a call without an install id', async () => {
      for (const pushInstallId of ['install-old', undefined]) {
        device.pushInstallId = pushInstallId
        delete device.pushInfo
        await update(
          { ...noPush, playServicesStatus: 1, installId: undefined },
          { phone: {} },
        )
        expect(device.fcmToken).toBe('old')
        expect(device).not.toHaveProperty('pushInfo')
      }
    })

    it('owns the device with the install id of the body when there is no header', async () => {
      await update(noPush, { phone: {} })
      expect(device.ownerInstallId).toBe(INSTALL)
    })

    it('changes nothing about push when the fields are missing', async () => {
      await update({ name: 'Office' })
      expect(device).toMatchObject({
        name: 'Office',
        fcmToken: 'old',
        pushInstallId: 'install-old',
        ownerInstallId: 'install-old',
        pullInfo: { pullCapable: true },
      })
      expect(device.apiKey).toBeUndefined()
    })

    it('is a push call when it has a token', async () => {
      await update({ ...noPush, fcmToken: 'new' })
      expect(device).toMatchObject({ fcmToken: 'new', pushInstallId: INSTALL })
      expect(device).not.toHaveProperty('fcmTokenInvalidatedAt')
    })

    it('uses the build that registers, not the one of the last heartbeat', async () => {
      device.appVersionInfo = { versionCode: 18 }
      await update(noPush)
      const row = message({ metadata: { appVersionCode: 18 } })
      await run([row])
      expect((await claim()).ids).toEqual([String(row._id)])
    })

    it('does not take a device over for a call without an install id', async () => {
      await update({ ...noPush, installId: undefined }, { phone: {} })
      expect(device.ownerInstallId).toBe('install-old')
      expect(device.apiKey).toBeUndefined()
    })

    it('changes no push fact for a replaced install', async () => {
      Object.assign(device, {
        replacedInstallAt: new Date(),
        replacingInstallId: 'install-new',
      })
      await update(noPush)
      expect(device).toMatchObject({
        fcmToken: 'old',
        ownerInstallId: 'install-old',
      })
      expect(device.pushInfo).not.toHaveProperty('playServicesStatus')
    })

    it('changes nothing for a sign-in key replaced by a takeover', async () => {
      const before = { ...device }
      await update(noPush, {
        apiKeyId: new Types.ObjectId(),
        replacedKey: true,
      })
      expect(device).toEqual(before)
    })

    it('changes nothing for the sign-in key whose revoke turned the device off', async () => {
      const keyId = new Types.ObjectId()
      device.turnedOffKeyId = keyId
      await update(noPush, { apiKeyId: keyId })
      expect(device).toMatchObject({
        fcmToken: 'old',
        ownerInstallId: 'install-old',
      })
    })

    describe('after a dashboard disconnect', () => {
      beforeEach(() => {
        delete device.fcmToken
        Object.assign(device, {
          enabled: false,
          turnedOffBy: 'dashboard-disconnect',
          turnedOffAt: new Date(),
          turnedOffInstallId: INSTALL,
        })
      })

      it('turns the device on for the install that owned it', async () => {
        await update(noPush)
        expect(device).toMatchObject({ enabled: true, ownerInstallId: INSTALL })
        expect(device).not.toHaveProperty('turnedOffBy')
      })

      it('refuses another install, as owner and for the push facts', async () => {
        await update(
          { ...noPush, installId: 'other' },
          { phone: { installId: 'other' } },
        )
        expect(device).toMatchObject({
          enabled: false,
          ownerInstallId: 'install-old',
        })
        expect(device.pushInfo).not.toHaveProperty('playServicesStatus')
        expect(device.apiKey).toBeUndefined()
      })

      it('refuses a call without an install id, also with no install on record', async () => {
        delete device.turnedOffInstallId
        await update({ ...noPush, installId: undefined }, { phone: {} })
        expect(device.enabled).toBe(false)
      })

      it('stays off over the device limit', async () => {
        billing.getUserLimits.mockResolvedValue({ deviceLimit: 1 })
        devices.seed({ user: userId, enabled: true })
        await update(noPush)
        expect(device).toMatchObject({
          enabled: false,
          turnedOffBy: 'dashboard-disconnect',
        })
      })

      it('stays off after the link page turned it off', async () => {
        device.turnedOffBy = 'link-page'
        await update(noPush)
        expect(device.enabled).toBe(false)
      })
    })
  })

  describe('heartbeat', () => {
    beforeEach(() => {
      device.fcmToken = 'token'
      device.pushInstallId = INSTALL
    })

    it.each([1, 3, 9])(
      'removes the token at status %s',
      async (playServicesStatus) => {
        const reply = await heartbeat({
          pushUnavailable: true,
          playServicesStatus,
        })
        expect(device).not.toHaveProperty('fcmToken')
        expect(device).not.toHaveProperty('pushInstallId')
        expect(reply.config).toMatchObject({
          deliveryMode: 'poll',
          pullEnabled: true,
          pollIntervalSeconds: 60,
        })
      },
    )

    it.each([0, 2, 18, undefined])(
      'keeps the token and the mode at status %s',
      async (status) => {
        const reply = await heartbeat({
          pushUnavailable: true,
          playServicesStatus: status,
          pushTokenError: 'TIMEOUT',
        })
        expect(device).toMatchObject({
          fcmToken: 'token',
          pushInstallId: INSTALL,
        })
        expect(device.pushInfo.tokenError).toBe('TIMEOUT')
        expect(reply.config).toMatchObject({
          deliveryMode: 'push',
          pullEnabled: false,
        })
        expect(reply.config).not.toHaveProperty('pollIntervalSeconds')
      },
    )

    it('polls at the first report of a build without push that replaced one with push', async () => {
      const reply = await heartbeat({
        pushUnavailable: true,
        pushTokenError: 'PUSH_NOT_IN_BUILD',
      })
      expect(device).not.toHaveProperty('fcmToken')
      expect(device.ownerInstallId).toBe(INSTALL)
      expect(reply.config).toMatchObject({
        deliveryMode: 'poll',
        pullEnabled: true,
        pollIntervalSeconds: 60,
      })
    })

    it('goes back to push with a token, and ends the stored problem', async () => {
      await heartbeat({
        pushUnavailable: true,
        playServicesStatus: 1,
        pushTokenError: 'E',
      })
      const reply = await heartbeat({ fcmToken: 'new' })
      expect(reply).toMatchObject({
        fcmTokenUpdated: true,
        config: { deliveryMode: 'push' },
      })
      expect(device.pushInfo).toMatchObject({
        playServicesStatus: null,
        tokenError: null,
      })
    })

    it('changes to poll after 6 hours without an answer, and back with a token', async () => {
      const report = { pushUnavailable: true, playServicesStatus: 0 }
      expect((await heartbeat(report)).config.deliveryMode).toBe('push')
      const inFlight = message()
      await run([inFlight])
      expect(sendEach).toHaveBeenCalledTimes(1)

      device.pushInfo.unavailableSince = new Date(Date.now() - 6 * HOUR)
      const reply = await heartbeat(report)
      expect(reply.config).toMatchObject({
        deliveryMode: 'poll',
        pollIntervalSeconds: 60,
      })
      expect(device.fcmToken).toBe('token')

      const waiting = message()
      await run([waiting])
      expect(sendEach).toHaveBeenCalledTimes(1)
      // The pushed one may still arrive, so no claim gets it
      expect((await claim()).ids).toEqual([String(waiting._id)])

      const back = await heartbeat({ fcmToken: 'token' })
      expect(back.config.deliveryMode).toBe('push')
      expect(device.pushInfo.unavailableSince).toBeNull()
    })

    it('says poll in the first heartbeat after a registration without a token', async () => {
      const created = await gateway.registerDevice(
        {
          pushUnavailable: true,
          playServicesStatus: 0,
          pullCapable: true,
          appVersionCode: 27,
        } as any,
        user,
        undefined,
        { installId: INSTALL },
      )
      device = devices.rows.find(
        (row) => String(row._id) === String(created._id),
      )!
      const reply = await heartbeat({
        pushUnavailable: true,
        playServicesStatus: 0,
      })
      expect(reply.config).toMatchObject({
        deliveryMode: 'poll',
        pullEnabled: true,
        pollIntervalSeconds: 60,
      })
    })

    it('never removes a token stored after it read the device', async () => {
      const read = devices.findById
      jest.spyOn(devices, 'findById').mockImplementationOnce((id) => {
        const result = read(id).then((row: Row) => {
          device.fcmToken = 'newer'
          return row
        })
        return result as any
      })
      await heartbeat({ pushUnavailable: true, playServicesStatus: 1 })
      expect(device.fcmToken).toBe('newer')
    })

    it.each([
      ['another install', 'install-b'],
      ['a call without an install id', undefined],
    ])(
      'keeps the token of the install that holds it for %s',
      async (_name, installId) => {
        delete device.pushInfo
        await gateway.heartbeat(
          String(device._id),
          {
            installId,
            pullCapable: true,
            pushUnavailable: true,
            playServicesStatus: 1,
          } as any,
          undefined,
          {},
        )
        expect(device).toMatchObject({
          fcmToken: 'token',
          pushInstallId: INSTALL,
        })
        expect(device).not.toHaveProperty('pushInfo')
      },
    )

    it('polls on a rejected token once the app reported again', async () => {
      Object.assign(device, {
        fcmTokenInvalidatedAt: new Date(Date.now() - HOUR),
        lastHeartbeat: new Date(Date.now() - 2 * HOUR),
      })
      const gone = message()
      await run([gone])
      expect(sendEach).toHaveBeenCalledTimes(1)
      expect((await heartbeat({})).config.deliveryMode).toBe('poll')
    })

    it('needs a report after a disconnect before a device without a token polls', async () => {
      delete device.fcmToken
      delete device.pushInfo
      const row = message()
      await run([row])
      expect(row.errorCode).toBe('PUSH_UNAVAILABLE')
      // Also a build that has no push fields
      expect((await heartbeat({})).config.deliveryMode).toBe('poll')
    })

    it('keeps the install known that held the token it removes', async () => {
      device.ownerInstallId = 'install-old'
      const row = message()
      const reply = await heartbeat({
        pushUnavailable: true,
        playServicesStatus: 1,
      })
      expect(device.ownerInstallId).toBe(INSTALL)
      expect(reply.config.notices).toEqual([])
      await run([row])
      expect((await claim('install-old')).ids).toEqual([])
      expect((await claim()).ids).toEqual([String(row._id)])
    })

    it('changes no push or claim fact for another install after a dashboard disconnect', async () => {
      Object.assign(device, {
        ownerInstallId: 'other',
        turnedOffBy: 'dashboard-disconnect',
        turnedOffInstallId: 'other',
        pushInfo: undefined,
        pullInfo: {},
      })
      await heartbeat({ pushUnavailable: true, playServicesStatus: 1 })
      expect(device.fcmToken).toBe('token')
      expect(device.pushInfo).toBeUndefined()
      expect(device.pullInfo).toEqual({})
      expect(device.ownerInstallId).toBe('other')
      expect(device.lastHeartbeat).toBeInstanceOf(Date)
    })
  })

  describe.each([true, false])(
    'the queue, with push ownership %s',
    (ownership) => {
      beforeEach(() => {
        if (ownership) process.env.RECOVERABLE_PUSH_FAILURES_ENABLED = 'true'
      })

      it('leaves messages for the claim, with no push, and hands each out once', async () => {
        const rows = [message(), message()]
        await run(rows)
        expect(sendEach).not.toHaveBeenCalled()
        expect(device.sentSMSCount).toBe(0)
        expect(batchStatus.refresh).toHaveBeenCalledWith([
          String(rows[0].smsBatch),
        ])

        const [first, second] = await Promise.all(
          [INSTALL, 'install-b'].map((installId) =>
            (gateway as any).takeClaimableMessages(
              String(device._id),
              new Date(),
              25,
              {
                installId,
                leaseMs: HOUR,
              },
            ),
          ),
        )
        expect(
          [...first, ...second].map((entry) => entry.smsId).sort(),
        ).toEqual(rows.map((row) => String(row._id)).sort())
        expect((await claim()).ids).toEqual([])
        expect(rows[0]).toMatchObject({
          status: 'dispatched',
          metadata: { transport: 'pull' },
        })
        expect(device.sentSMSCount).toBe(2)
        expect(users.markMilestone).toHaveBeenCalledWith(userId, 'firstSmsAt')
      })

      it('counts a message once when it is offered again after a lost reply', async () => {
        const row = message()
        await run([row])
        await claim()
        row.metadata.claimableAt = new Date(Date.now() - 1000)
        expect((await claim()).ids).toEqual([String(row._id)])
        expect(device.sentSMSCount).toBe(1)
      })

      it('waits also for a device silent for days', async () => {
        device.lastHeartbeat = new Date(Date.now() - 60 * HOUR)
        const row = message()
        await run([row])
        expect(row.status).toBe('pending')
      })

      it('never pushes a message left for a claim when the run repeats after push is back', async () => {
        const row = message()
        await run([row])
        device.fcmToken = 'new'
        await run([row])
        expect(sendEach).not.toHaveBeenCalled()
        expect((await claim()).ids).toEqual([String(row._id)])
      })

      it('never pushes a claimed message again when the app can no longer claim', async () => {
        const row = message()
        await run([row])
        await claim()
        Object.assign(device, {
          fcmToken: 'new',
          pullInfo: { pullCapable: false },
        })
        await run([row])
        expect(sendEach).not.toHaveBeenCalled()
      })

      it('never offers a pushed message to a claim after push is gone', async () => {
        device.fcmToken = 'token'
        const row = message()
        await run([row])
        expect(sendEach).toHaveBeenCalledTimes(1)
        delete device.fcmToken
        if (ownership) await run([row])
        expect((await claim()).ids).toEqual([])
        expect(sendEach).toHaveBeenCalledTimes(1)
      })

      it('pushes a queued message when push is back before its turn, and polls the other way', async () => {
        device.fcmToken = 'token'
        const pushed = message()
        await run([pushed])
        expect(sendEach.mock.calls[0][0][0].token).toBe('token')
        delete device.fcmToken
        const left = message()
        await run([left])
        expect(sendEach).toHaveBeenCalledTimes(1)
        expect((await claim()).ids).toEqual([String(left._id)])
      })

      it('asks for messages with a token the push service rejected', async () => {
        Object.assign(device, {
          fcmToken: 'dead',
          fcmTokenInvalidatedAt: new Date(Date.now() - HOUR),
          lastHeartbeat: new Date(),
        })
        const row = message()
        await run([row])
        expect(sendEach).not.toHaveBeenCalled()
        expect((await claim()).ids).toEqual([String(row._id)])
      })

      it('hands out a message scheduled longer ago than the claim window', async () => {
        const row = message({ requestedAt: new Date(Date.now() - 200 * HOUR) })
        await run([row])
        const reply = await claim()
        expect(reply.ids).toEqual([String(row._id)])
        expect((await claim()).ids).toEqual([])
      })

      it('fails at once with a clear reason when nothing can reach the device', async () => {
        device.pullInfo = undefined
        const row = message()
        await run([row])
        expect(sendEach).not.toHaveBeenCalled()
        expect(row).toMatchObject({
          status: 'failed',
          errorCode: 'PUSH_UNAVAILABLE',
        })
        expect(webhooks.deliverNotification).toHaveBeenCalledTimes(1)
      })

      it('fails at once when claiming is switched off for the device', async () => {
        device.configOverrides = { pullEnabled: false }
        const row = message()
        await run([row])
        expect(row.errorCode).toBe('PUSH_UNAVAILABLE')
        await expect(claim()).rejects.toMatchObject({ status: 403 })
      })

      it('still withholds messages of a paused device', async () => {
        process.env.FCM_SEND_SKIP_DEVICE_IDS = String(device._id)
        const row = message()
        await run([row])
        expect(row.errorCode).toBe('FCM_SEND_SKIPPED')
        expect((await claim()).ids).toEqual([])
      })

      it('gives back the device time it reserved', async () => {
        device.dispatchBusyUntil = new Date(Date.now() + HOUR)
        const released = jest.spyOn(devices, 'updateOne')
        await run([message()], { inDeviceBacklog: true, backlogDelayMs: 5000 })
        // The device mark and the released time
        expect(released).toHaveBeenCalledTimes(2)
      })
    },
  )

  describe('who may claim', () => {
    let row: Row
    beforeEach(async () => {
      row = message()
      await run([row])
    })

    it('gives another install nothing, and does not tell it to ask often', async () => {
      const reply = await claim('install-b')
      expect(reply).toMatchObject({ data: [], more: false })
      const refused = {
        pullEnabled: false,
        deliveryMode: 'none',
        notices: [REFUSED_NOTICE],
      }
      expect(reply.config).toMatchObject(refused)
      expect(reply.config).not.toHaveProperty('pollIntervalSeconds')
      const beat = await gateway.heartbeat(
        String(device._id),
        { installId: 'install-b', pullCapable: true } as any,
        undefined,
        { installId: 'install-b' },
      )
      expect(beat.pendingCount).toBe(0)
      expect(beat.config).toMatchObject(refused)
      expect(beat.config).not.toHaveProperty('pollIntervalSeconds')
      const own = await claim()
      expect(own.ids).toEqual([String(row._id)])
      expect(own.config).toMatchObject({ deliveryMode: 'poll', notices: [] })
      expect((await heartbeat({})).config).toMatchObject({
        deliveryMode: 'poll',
        notices: [],
      })
    })

    it('has a notice for a refused install that every app build accepts', () => {
      expect(validNotice(REFUSED_NOTICE)).toEqual(REFUSED_NOTICE)
    })

    it('keeps the notice ids that released apps look for', () => {
      expect(REFUSED_NOTICE.id).toBe('device-other-install')
      expect(MOVED_NOTICE.id).toBe('device-moved')
    })

    it('shows no such notice on a device with push', async () => {
      Object.assign(device, { fcmToken: 'token', pushInstallId: INSTALL })
      // Refused as well while the messages left before are collected
      const reply = await claim('install-b')
      expect(reply).toMatchObject({ data: [], config: { notices: [] } })
      const beat = await gateway.heartbeat(
        String(device._id),
        { installId: 'install-b', pullCapable: true } as any,
        undefined,
        { installId: 'install-b' },
      )
      expect(beat.config).toMatchObject({ deliveryMode: 'push', notices: [] })
    })

    describe('when another phone with push still reports', () => {
      const beat = (header: Row) =>
        gateway.heartbeat(
          String(device._id),
          {
            installId: 'install-a2',
            fcmToken: 'token-a2',
            appVersionCode: 27,
            pullCapable: true,
          } as any,
          undefined,
          header,
        )

      // Build 2.10.0 sends its id in the body only
      it.each([[{ installId: 'install-a2' }], [{}]])(
        'its heartbeat does not take the messages over, with headers %o',
        async (header) => {
          const reply = await beat(header)
          expect(device).not.toHaveProperty('fcmToken')
          expect(device).not.toHaveProperty('pushInstallId')
          expect(device.ownerInstallId).toBe(INSTALL)
          expect(reply).toMatchObject({
            fcmTokenUpdated: false,
            config: { notices: [REFUSED_NOTICE] },
          })
          expect((await claim()).ids).toEqual([String(row._id)])
        },
      )

      it('its old build does not stop the claims of the owner', async () => {
        await gateway.heartbeat(
          String(device._id),
          {
            fcmToken: 'token-a2',
            appVersionCode: 11,
            appVersionName: '2.5.0',
          } as any,
          undefined,
          {},
        )
        expect(device.appVersionCode).toBe(27)
        expect(device).not.toHaveProperty('appVersionInfo')
        expect(device).not.toHaveProperty('appVersionHistory')
        expect((await claim()).ids).toEqual([String(row._id)])
      })

      it('its reconnect does', async () => {
        await gateway.updateDevice(
          String(device._id),
          { fcmToken: 'token-a2', installId: 'install-a2' } as any,
          {
            phone: { installId: 'install-a2' },
            requestKeyId: new Types.ObjectId(),
          },
        )
        expect(device).toMatchObject({
          fcmToken: 'token-a2',
          ownerInstallId: 'install-a2',
        })
      })

      it('its heartbeat brings the token as before when no owner is known', async () => {
        delete device.ownerInstallId
        expect((await beat({})).fcmTokenUpdated).toBe(true)
        expect(device).toMatchObject({
          fcmToken: 'token-a2',
          pushInstallId: 'install-a2',
        })
      })
    })

    it('serves the install that brought the last push token', async () => {
      Object.assign(device, {
        ownerInstallId: undefined,
        pushInstallId: INSTALL,
      })
      expect((await claim('install-b')).ids).toEqual([])
      expect((await claim()).ids).toEqual([String(row._id)])
    })

    it('gives another install nothing after push is back with claiming on', async () => {
      process.env.PULL_ENABLED = 'true'
      Object.assign(device, { fcmToken: 'token', pushInstallId: INSTALL })
      const reply = await claim('install-b')
      expect(reply).toMatchObject({
        data: [],
        config: { deliveryMode: 'push', notices: [] },
      })
      expect((await claim()).ids).toEqual([String(row._id)])
    })

    it('makes the first install that asks the owner when none is known', async () => {
      delete device.ownerInstallId
      expect((await claim('install-b')).ids).toEqual([String(row._id)])
      expect(device.ownerInstallId).toBe('install-b')
      const next = message()
      await run([next])
      expect((await claim()).ids).toEqual([])
    })

    it('serves a reinstalled app after it reconnects, and no longer the old one', async () => {
      Object.assign(device, { fcmToken: 'dead', pushInstallId: INSTALL })
      await gateway.updateDevice(
        String(device._id),
        {
          pushUnavailable: true,
          playServicesStatus: 0,
          pullCapable: true,
          installId: 'install-new',
        } as any,
        {
          phone: { installId: 'install-new' },
          requestKeyId: new Types.ObjectId(),
        },
      )
      expect((await claim()).ids).toEqual([])
      expect((await claim('install-new')).ids).toEqual([String(row._id)])
    })

    it('never gives a message left for a claim to the older endpoint', async () => {
      process.env.RECOVERY_POLL_ENABLED = 'true'
      row.requestedAt = new Date(Date.now() - HOUR)
      expect(
        await gateway.claimPendingMessages(String(device._id), {}),
      ).toEqual([])
      expect(row.status).toBe('pending')
    })
  })

  describe('the queries on messages', () => {
    const queries = () => {
      const names = [
        'find',
        'exists',
        'countDocuments',
        'findOneAndUpdate',
      ] as const
      const spies = names.map((name) => jest.spyOn(sms, name as any))
      return () =>
        names.flatMap((name, i) => spies[i].mock.calls.map(() => name))
    }

    it('are one count for the heartbeat of a push device, and one read for its claim', async () => {
      Object.assign(device, { fcmToken: 'token', pushInstallId: INSTALL })
      const made = queries()
      await heartbeat({ fcmToken: 'token' })
      expect(made()).toEqual(['countDocuments'])
      await expect(claim(INSTALL, 'c1')).rejects.toMatchObject({ status: 403 })
      expect(made()).toEqual(['countDocuments'])
      process.env.PULL_ENABLED = 'true'
      await claim(INSTALL, 'c1')
      expect(made()).toEqual(['countDocuments', 'findOneAndUpdate'])
    })

    it('look up a repeated claim only when it names the last id again', async () => {
      await claim(INSTALL, 'c1')
      const made = queries()
      await claim(INSTALL, 'c2')
      expect(made()).toEqual(['findOneAndUpdate'])
      await claim(INSTALL, 'c2')
      expect(made()).toContain('find')
    })

    it('stop looking for waiting messages once none waits', async () => {
      await run([message()])
      expect(device.messagesLeftAt).toBeInstanceOf(Date)
      await claim()
      // Kept for a while, as a run may still write its messages
      expect(device.messagesLeftAt).toBeInstanceOf(Date)
      device.messagesLeftAt = new Date(Date.now() - HOUR)
      await claim()
      expect(device).not.toHaveProperty('messagesLeftAt')
    })

    it('keep the mark when more messages are left during the check', async () => {
      device.messagesLeftAt = new Date(Date.now() - HOUR)
      const exists = sms.exists
      jest.spyOn(sms, 'exists').mockImplementation(async (filter) => {
        const found = await exists(filter)
        device.messagesLeftAt = new Date()
        return found
      })
      await claim()
      expect(device.messagesLeftAt).toBeInstanceOf(Date)
    })
  })

  it('counts the messages a claim took before it broke off', async () => {
    await run([message(), message()])
    const take = sms.findOneAndUpdate
    let calls = 0
    jest.spyOn(sms, 'findOneAndUpdate').mockImplementation((...args) => {
      if (++calls === 2) throw new Error('down')
      return take(...args)
    })
    await expect(claim(INSTALL, 'c1')).rejects.toThrow('down')
    expect(device.sentSMSCount).toBe(1)
  })

  describe('messages that still wait when push is back', () => {
    let row: Row
    beforeEach(async () => {
      row = message()
      await run([row])
      device.fcmToken = 'new'
    })

    it('keeps claiming on in the heartbeat until the phone has them', async () => {
      const reply = await heartbeat({ fcmToken: 'new' })
      expect(reply).toMatchObject({
        pendingCount: 1,
        config: { deliveryMode: 'push', pullEnabled: true },
      })
      expect(reply.config).not.toHaveProperty('pollIntervalSeconds')

      const claimed = await claim()
      expect(claimed.ids).toEqual([String(row._id)])
      expect(claimed.config.pullEnabled).toBe(false)
      expect((await heartbeat({ fcmToken: 'new' })).config.pullEnabled).toBe(
        false,
      )
      await expect(claim()).rejects.toMatchObject({ status: 403 })
    })

    it('does not override an admin who switched claiming off', async () => {
      device.configOverrides = { pullEnabled: false }
      expect((await heartbeat({ fcmToken: 'new' })).config.pullEnabled).toBe(
        false,
      )
      await expect(claim()).rejects.toMatchObject({ status: 403 })
    })
  })

  describe('a claim repeated after a lost reply', () => {
    let row: Row
    beforeEach(async () => {
      row = message()
      await run([row])
      expect((await claim(INSTALL, 'c1')).ids).toEqual([String(row._id)])
    })
    const again = (installId = INSTALL, claimId = 'c1') =>
      claim(installId, claimId)

    it('gets the same messages, with no new attempt and no new count', async () => {
      const reply = await again()
      expect(reply.data).toEqual([
        expect.objectContaining({
          smsId: String(row._id),
          message: 'hi',
          recipients: ['+15555550123'],
        }),
      ])
      expect(row.dispatchAttempts).toBe(1)
      expect(device.sentSMSCount).toBe(1)
    })

    it.each([
      ['another id', INSTALL, 'c2'],
      ['an id that is too long', INSTALL, 'c1'.padEnd(65, 'x')],
      ['another install', 'install-b', 'c1'],
    ])('gets nothing back for %s', async (_name, installId, claimId) => {
      expect((await again(installId, claimId)).ids).toEqual([])
    })

    it('gets nothing back without an id', async () => {
      expect((await claim()).ids).toEqual([])
    })

    it('finds nothing of another device', async () => {
      const first = device
      device = devices.seed({ ...first, _id: new Types.ObjectId() })
      expect((await again()).ids).toEqual([])
    })

    it.each([
      ['failed', { status: 'failed', errorCode: 'SIM_SLOT_EMPTY' }],
      ['sent', { status: 'sent' }],
      ['delivered', { status: 'delivered' }],
      [
        'an earlier problem',
        {
          status: 'unknown',
          issueHistory: [{ code: '1', source: 'device', at: new Date() }],
        },
      ],
    ])('leaves out a message the phone reported: %s', async (_name, report) => {
      Object.assign(row, report)
      const waiting = message()
      await run([waiting])
      // The id has no open message any more, so the call is a normal claim
      expect((await again()).ids).toEqual([String(waiting._id)])
    })

    it('leaves out a message the app reported as interrupted', async () => {
      row.status = 'unknown'
      delete row.metadata.claimableAt
      expect((await again()).ids).toEqual([])
    })

    it('keeps the claim window', async () => {
      const old = new Date(Date.now() - 73 * HOUR)
      Object.assign(row, { requestedAt: old, dispatchDueAt: old })
      expect((await again()).ids).toEqual([])
    })

    it('says that more is waiting', async () => {
      await run([message()])
      expect(await again()).toMatchObject({
        more: true,
        ids: [String(row._id)],
      })
      expect((await claim(INSTALL, 'c2')).ids).toHaveLength(1)
    })

    it('works after push came back', async () => {
      device.fcmToken = 'new'
      expect((await again()).ids).toEqual([String(row._id)])
      row.status = 'sent'
      await expect(again()).rejects.toMatchObject({ status: 403 })
    })

    it('waits for the cooldown, so an earlier call that still runs can end first', async () => {
      device.lastClaimAt = new Date()
      await expect(
        gateway.claimMessages(String(device._id), {
          installId: INSTALL,
          claimId: 'c1',
        } as any),
      ).rejects.toMatchObject({ status: 429 })
    })

    it('offers the message again with a new attempt when the lease ended', async () => {
      row.metadata.claimableAt = new Date(Date.now() - 1000)
      expect((await again()).ids).toEqual([String(row._id)])
      expect(row.dispatchAttempts).toBe(2)
    })
  })

  describe('bulk jobs', () => {
    it('clears the parked state of a resumed message', async () => {
      const row = message({
        dispatchDueAt: new Date(Date.now() + 1000 * HOUR),
        metadata: { bulkParked: true, bulkUnpark: 'run' },
      })
      await run([row], { bulkJobId: 'job' })
      expect(row.metadata).not.toHaveProperty('bulkParked')
      expect(row.dispatchDueAt.getTime()).toBeLessThanOrEqual(Date.now())
    })
  })

  describe('a bulk job that is paused', () => {
    let job: Row
    let waves: BulkWaveControl
    const wave = (row: Row) =>
      run([row], {
        bulkJobId: String(job._id),
        smsBatchId: String(row.smsBatch),
      })
    const later = (row: Row, hours: number) => {
      const at = new Date(Date.now() - hours * HOUR)
      for (const field of ['requestedAt', 'dispatchDueAt']) {
        if (row[field] && row[field] < new Date(Date.now() + HOUR))
          row[field] = at
      }
      if (row.metadata.claimableAt) row.metadata.claimableAt = at
    }

    beforeEach(() => {
      job = bulkJobs.seed({ status: 'running' })
      waves = new BulkWaveControl(
        bulkJobs as any,
        sms as any,
        { add: jest.fn() } as any,
        batchStatus as any,
        { add: jest.fn() } as any,
      )
      processor = new SmsQueueProcessor(
        devices as any,
        sms as any,
        webhooks as any,
        users as any,
        batchStatus as any,
        waves,
      )
    })

    it('loses no message in a pause of a week, and sends them once after it', async () => {
      const row = message({ metadata: { bulkJob: job._id } })
      await wave(row)
      job.status = 'paused'
      await waves.parkLeft(job._id, row.smsBatch)
      expect(row).toMatchObject({
        status: 'pending',
        metadata: { bulkParked: true },
      })
      expect(job.hasParked).toBe(true)
      later(row, 168)
      await sweep.handlePendingSmsTimeout()
      expect((await claim()).ids).toEqual([])
      expect(row.status).toBe('pending')

      // The resume queues it again
      job.status = 'running'
      await wave(row)
      expect((await claim()).ids).toEqual([String(row._id)])
      expect((await claim()).ids).toEqual([])
    })

    it('pushes a parked message after the resume when push is back', async () => {
      process.env.RECOVERABLE_PUSH_FAILURES_ENABLED = 'true'
      const row = message({ metadata: { bulkJob: job._id } })
      await wave(row)
      job.status = 'paused'
      await waves.parkLeft(job._id, row.smsBatch)
      job.status = 'running'
      device.fcmToken = 'token'
      await wave(row)
      expect(sendEach).toHaveBeenCalledTimes(1)
      expect(row.status).toBe('dispatched')
    })

    it('parks a message a claim meets, when the pause missed it', async () => {
      const row = message({ metadata: { bulkJob: job._id } })
      await wave(row)
      job.status = 'paused'
      expect((await claim()).ids).toEqual([])
      expect(row).toMatchObject({
        status: 'pending',
        metadata: { bulkParked: true },
      })
      expect(row.metadata).not.toHaveProperty('claimableAt')
      expect(row.metadata).not.toHaveProperty('handedTo')
      expect(job.hasParked).toBe(true)
    })

    it('keeps the flag of the job when a resume clears it while a claim parks a message', async () => {
      const row = message({ metadata: { bulkJob: job._id } })
      await wave(row)
      job.status = 'paused'
      const write = sms.updateOne
      jest.spyOn(sms, 'updateOne').mockImplementation((...args) => {
        delete job.hasParked
        return write(...args)
      })
      await claim()
      expect(row.metadata).toMatchObject({ bulkParked: true })
      expect(job.hasParked).toBe(true)
    })

    describe('after the device took a message and did not report', () => {
      let row: Row
      beforeEach(async () => {
        row = message({ metadata: { bulkJob: job._id } })
        await wave(row)
        expect((await claim()).ids).toEqual([String(row._id)])
        row.metadata.claimableAt = new Date(Date.now() - 1000)
        job.status = 'paused'
        await waves.parkLeft(job._id, row.smsBatch)
        expect((await claim()).ids).toEqual([])
        // Not parked: no resume would find it
        expect(row.metadata).not.toHaveProperty('bulkParked')
        expect(row.metadata.handedTo).toBe(INSTALL)
      })

      it('offers it again after the resume', async () => {
        job.status = 'running'
        expect((await claim()).ids).toEqual([String(row._id)])
      })

      it('does not offer it after a cancel, and ends it at 73 hours', async () => {
        job.status = 'cancelled'
        await waves.cancelRows({ smsBatch: row.smsBatch }, new Date())
        expect((await claim()).ids).toEqual([])
        later(row, 74)
        await sweep.handlePendingSmsTimeout()
        expect(row).toMatchObject({
          status: 'failed',
          errorCode: 'NO_STATUS_REPORT',
        })
      })

      it('ends it at 73 hours also while the job is still paused', async () => {
        later(row, 74)
        await sweep.handlePendingSmsTimeout()
        expect(row).toMatchObject({
          status: 'failed',
          errorCode: 'NO_STATUS_REPORT',
        })
        expect(webhooks.deliverNotification).toHaveBeenCalledTimes(1)
      })
    })

    it('drops the old claim time when a repeated wave parks a message', async () => {
      const row = message({ metadata: { bulkJob: job._id } })
      await wave(row)
      jest.spyOn(bulkJobs, 'findOne').mockImplementationOnce(() => {
        throw new Error('down')
      })
      await wave(row)
      expect(row.metadata).toMatchObject({ bulkParked: true })
      expect(row.metadata).not.toHaveProperty('claimableAt')
      // The next wave leaves it again
      await wave(row)
      expect((await claim()).ids).toEqual([String(row._id)])
    })

    it('parks the messages of a wave that ran into the pause', async () => {
      const row = message({ metadata: { bulkJob: job._id } })
      jest.spyOn(waves, 'apply').mockImplementation(async () => {
        job.status = 'paused'
        return 'send'
      })
      await wave(row)
      expect(row.metadata).toMatchObject({ bulkParked: true })
    })

    it('cancels the messages the device did not take yet', async () => {
      const [taken, waiting] = [message(), message()]
      await wave(taken)
      await claim()
      await wave(waiting)
      expect(await waves.cancelRows({ device: device._id }, new Date())).toBe(1)
      expect(waiting.status).toBe('cancelled')
      expect((await claim()).ids).toEqual([])
    })
  })

  describe('an error while messages are left for a claim', () => {
    const failing = () =>
      jest.spyOn(sms, 'updateMany').mockImplementationOnce(() => {
        throw new Error('down')
      })
    const runWith = (row: Row, add: jest.Mock) =>
      processor.handleSendSms({
        id: 1,
        queue: { add },
        data: {
          deviceId: String(device._id),
          smsBatchId: String(row.smsBatch),
          fcmMessages: [
            { data: { smsData: JSON.stringify({ smsId: String(row._id) }) } },
          ],
          inDeviceBacklog: true,
        },
      } as any)

    it('runs the job again later, and then the device gets them', async () => {
      const row = message()
      const add = jest.fn()
      failing()
      await runWith(row, add)
      const [name, data, options] = add.mock.calls[0]
      expect(name).toBe('send-sms')
      expect(data).toMatchObject({ leaveRetry: 1, inDeviceBacklog: false })
      expect(options.delay).toBe(60_000)
      await processor.handleSendSms({ id: 2, queue: { add }, data } as any)
      expect(add).toHaveBeenCalledTimes(1)
      expect((await claim()).ids).toEqual([String(row._id)])
    })

    it('fails them when no later run can be queued', async () => {
      const row = message()
      failing()
      const released = jest.spyOn(processor as any, 'releaseDeviceBacklog')
      await runWith(row, jest.fn().mockRejectedValue(new Error('no queue')))
      expect(released).toHaveBeenCalledTimes(1)
      expect(row).toMatchObject({
        status: 'failed',
        errorCode: 'DISPATCH_FAILED',
      })
      expect(webhooks.deliverNotification).toHaveBeenCalledTimes(1)
    })

    it.each(['sendSMS', 'sendBulkSMS'] as const)(
      'fails a direct %s with a 400',
      async (send) => {
        jest.spyOn(gateway as any, 'getRecipientsPreview').mockReturnValue('')
        failing()
        const recipients = ['+15555550123']
        await expect(
          gateway[send](String(device._id), {
            message: 'a',
            recipients,
            messages: [{ message: 'b', recipients }],
          } as any),
        ).rejects.toMatchObject({
          status: 400,
          response: { error: 'Failed to send SMS' },
        })
        expect(sms.rows.map((row) => row.status)).toEqual(['failed'])
      },
    )
  })

  describe('with the queue switched off', () => {
    beforeEach(() => {
      jest.spyOn(gateway as any, 'getRecipientsPreview').mockReturnValue('')
    })
    const recipients = ['+15555550123', '+15555550124']

    it('leaves a single and a bulk send for the claim', async () => {
      const one = await gateway.sendSMS(String(device._id), {
        message: 'a',
        recipients,
      } as any)
      const many = await gateway.sendBulkSMS(String(device._id), {
        messageTemplate: 'b',
        messages: [{ message: 'b', recipients }],
      } as any)
      expect(one).toMatchObject({ success: true, recipientCount: 2 })
      expect(many).toMatchObject({ success: true, recipientCount: 2 })
      expect(sendEach).not.toHaveBeenCalled()
      expect((await claim()).ids).toHaveLength(4)
      expect(device.sentSMSCount).toBe(4)
    })

    it('fails at once with the reason when nothing can reach the device', async () => {
      device.pullInfo = undefined
      await expect(
        gateway.sendSMS(String(device._id), {
          message: 'a',
          recipients,
        } as any),
      ).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'PUSH_UNAVAILABLE' },
      })
      // A bulk send answers as it does when every push fails
      const many = await gateway.sendBulkSMS(String(device._id), {
        messageTemplate: 'b',
        messages: [{ message: 'b', recipients }],
      } as any)
      expect(many).toMatchObject({
        success: false,
        successCount: 0,
        failureCount: 2,
      })
      expect(many.fcmResponses).toHaveLength(2)
      expect(sms.rows.map((row) => row.errorCode)).toEqual(
        Array(4).fill('PUSH_UNAVAILABLE'),
      )
    })
  })

  // The mode of a device that has a push token, on a server without Firebase
  describe('on a server without push', () => {
    const recipients = ['+15555550123']
    const send = () =>
      gateway.sendSMS(String(device._id), { message: 'a', recipients } as any)
    const sendBulk = () =>
      gateway.sendBulkSMS(String(device._id), {
        messageTemplate: 'b',
        messages: [{ message: 'b', recipients }],
      } as any)

    beforeEach(() => {
      jest.spyOn(gateway as any, 'getRecipientsPreview').mockReturnValue('')
      jest.spyOn(pushSwitch, 'pushIsOff').mockReturnValue(true)
      // As the library does without its setup
      ;(firebaseAdmin.messaging as unknown as jest.Mock).mockImplementation(() => {
        throw new Error('The default Firebase app does not exist.')
      })
      device.fcmToken = 'token'
      device.pushInstallId = INSTALL
      delete device.pushInfo
    })
    afterEach(() => {
      expect(firebaseAdmin.messaging).not.toHaveBeenCalled()
      ;(firebaseAdmin.messaging as unknown as jest.Mock).mockImplementation(
        () => ({ sendEach }),
      )
    })

    it('tells the device to ask, also in the reply that brings a token', async () => {
      const reply = await heartbeat({ fcmToken: 'token-2' })
      expect(device.fcmToken).toBe('token-2')
      expect(reply.config).toMatchObject({
        deliveryMode: 'poll',
        pullEnabled: true,
        pollIntervalSeconds: 60,
      })
    })

    it('leaves direct, bulk and queued messages for the claim', async () => {
      await send()
      await sendBulk()
      const queued = message()
      await run([queued])
      expect((await claim()).ids).toHaveLength(3)
      expect(queued.status).toBe('dispatched')
    })

    it('keeps a message sent before the first heartbeat of a device with a token', async () => {
      const created: any = await gateway.registerDevice(
        {
          brand: 'Google',
          model: 'New',
          buildId: 'b',
          appVersionCode: 22,
          fcmToken: 'token-new',
          installId: INSTALL,
        } as any,
        user,
        new Types.ObjectId(),
        { installId: INSTALL },
      )
      expect(created).not.toHaveProperty('pullInfo')
      device = devices.rows.find((row) => String(row._id) === String(created._id))
      await send()
      await heartbeat({ fcmToken: 'token-new', appVersionCode: 22 })
      expect((await claim()).ids).toEqual([String(sms.rows[0]._id)])
    })

    it('keeps a message sent before the first heartbeat of a device that is back with a newer build', async () => {
      device.pullInfo = undefined
      device.appVersionCode = 18
      device.appVersionInfo = { versionCode: 18, versionName: '2.8.0' }
      await gateway.updateDevice(
        String(device._id),
        {
          appVersionCode: 27,
          appVersionName: '2.12.0',
          fcmToken: 'token-new',
          installId: INSTALL,
        } as any,
        { phone: { installId: INSTALL } },
      )
      await send()
      expect(sms.rows[0].status).toBe('pending')
      await heartbeat({ fcmToken: 'token-new', appVersionCode: 27 })
      expect((await claim()).ids).toEqual([String(sms.rows[0]._id)])
    })

    it('keeps serving the app after a call that names an old version and no token', async () => {
      // As its heartbeat stored it
      device.appVersionInfo = { versionCode: 27, versionName: '2.12.0' }
      await gateway.updateDevice(String(device._id), { appVersionCode: 18 } as any, {})
      await send()
      expect((await claim()).ids).toEqual([String(sms.rows[0]._id)])
    })

    describe('when an older build said that it cannot claim', () => {
      const register = (input: Row) =>
        gateway.updateDevice(
          String(device._id),
          { fcmToken: 'token-new', installId: INSTALL, ...input } as any,
          { phone: { installId: INSTALL } },
        )
      beforeEach(() => {
        device.pullInfo = { pullCapable: false }
        device.appVersionInfo = { versionCode: 18, versionName: '2.8.0' }
      })

      it('keeps a message sent before the first heartbeat of a newer build', async () => {
        await register({ appVersionCode: 27 })
        await send()
        expect((await claim()).ids).toEqual([String(sms.rows[0]._id)])
      })

      it.each([
        ['the same build', { appVersionCode: 18 }],
        ['a call without a build', {}],
        ['a build that says it cannot', { appVersionCode: 27, pullCapable: false }],
      ])('still counts for %s', async (_name, input) => {
        await register(input)
        expect(device.pullInfo.pullCapable).toBe(false)
      })
    })

    describe('with two installs of the device', () => {
      const other = 'install-b'
      const otherBeat = () =>
        gateway.heartbeat(
          String(device._id),
          {
            installId: other,
            fcmToken: 'token-b',
            appVersionCode: 27,
            pullCapable: true,
          } as any,
          undefined,
          { installId: other },
        )

      it('a heartbeat with a token does not take the messages over', async () => {
        const reply = await otherBeat()
        expect(reply).toMatchObject({
          fcmTokenUpdated: false,
          config: { pullEnabled: false, notices: [REFUSED_NOTICE] },
        })
        expect(device).toMatchObject({ fcmToken: 'token', pushInstallId: INSTALL })
        await send()
        expect((await claim(other)).ids).toEqual([])
        expect((await claim()).ids).toEqual([String(sms.rows[0]._id)])
      })

      it('nor when only the token names the install that holds the device', async () => {
        delete device.ownerInstallId
        await otherBeat()
        expect(device).toMatchObject({ fcmToken: 'token', pushInstallId: INSTALL })
        await send()
        expect((await claim(other)).ids).toEqual([])
        expect((await claim()).ids).toEqual([String(sms.rows[0]._id)])
      })

      describe('when the other install writes after the heartbeat read the device', () => {
        const heartbeatDuring = (input: Row, meanwhile: () => Promise<unknown>) => {
          const read = devices.findById
          jest.spyOn(devices, 'findById').mockImplementationOnce((id) =>
            read(id).then(async (row: Row) => {
              await meanwhile()
              return row
            }),
          )
          return heartbeat(input)
        }
        const onlyTheOtherIsServed = async () => {
          await send()
          expect((await claim()).ids).toEqual([])
          expect((await claim(other)).ids).toEqual([String(sms.rows[0]._id)])
        }

        it('does not put its id beside the token of the other', async () => {
          delete device.ownerInstallId
          delete device.pushInstallId
          await heartbeatDuring({ fcmToken: 'token', appVersionCode: 18 }, otherBeat)
          expect(device).toMatchObject({
            fcmToken: 'token-b',
            pushInstallId: other,
            // The old build of the caller would stop the claims of the other
            appVersionCode: 27,
            appVersionInfo: { versionCode: 27 },
          })
          await onlyTheOtherIsServed()
        })

        it('does not put a new token beside the id of the other', async () => {
          await heartbeatDuring({ fcmToken: 'token-2' }, () =>
            gateway.updateDevice(
              String(device._id),
              { fcmToken: 'token-b', installId: other, appVersionCode: 27 } as any,
              { phone: { installId: other } },
            ),
          )
          expect(device).toMatchObject({ fcmToken: 'token-b', pushInstallId: other })
          await onlyTheOtherIsServed()
        })

        it('does not store its build when it reports that push is gone', async () => {
          const reply = await heartbeatDuring(
            { pushUnavailable: true, pushTokenError: 'PUSH_NOT_IN_BUILD', appVersionCode: 18 },
            () =>
              gateway.updateDevice(
                String(device._id),
                { fcmToken: 'token-b', installId: other, appVersionCode: 27 } as any,
                { phone: { installId: other } },
              ),
          )
          expect(reply.config).toMatchObject({ pullEnabled: false, notices: [REFUSED_NOTICE] })
          expect(device).toMatchObject({ fcmToken: 'token-b', appVersionCode: 27 })
          await onlyTheOtherIsServed()
        })

        it('stores its build when only its own token changed', async () => {
          await heartbeatDuring({ fcmToken: 'token-2', appVersionCode: 28 }, () =>
            gateway.updateDevice(
              String(device._id),
              { fcmToken: 'token-3', installId: INSTALL } as any,
              { phone: { installId: INSTALL } },
            ),
          )
          expect(device).toMatchObject({
            fcmToken: 'token-3',
            pushInstallId: INSTALL,
            appVersionCode: 28,
          })
        })

        it('does not become a second owner after a claim of the other', async () => {
          delete device.ownerInstallId
          delete device.pushInstallId
          const reply = await heartbeatDuring({ fcmToken: 'token' }, () => claim(other))
          expect(reply.config).toMatchObject({ pullEnabled: false, notices: [REFUSED_NOTICE] })
          expect(device.ownerInstallId).toBe(other)
          expect(device).not.toHaveProperty('pushInstallId')
        })
      })

      it('a reconnect takes them over', async () => {
        await gateway.updateDevice(
          String(device._id),
          { fcmToken: 'token-b', installId: other, appVersionCode: 27 } as any,
          { phone: { installId: other } },
        )
        await send()
        expect((await claim()).ids).toEqual([])
        expect((await claim(other)).ids).toEqual([String(sms.rows[0]._id)])
      })

      // Such a build names its install in the body only, so the owner stays old
      it('serves a reinstalled app that sends no install header', async () => {
        await gateway.updateDevice(
          String(device._id),
          { fcmToken: 'token-b', installId: other, appVersionCode: 22 } as any,
          {},
        )
        const reply = await gateway.heartbeat(
          String(device._id),
          {
            installId: other,
            fcmToken: 'token-b',
            appVersionCode: 22,
            pullCapable: true,
          } as any,
          undefined,
          {},
        )
        expect(reply.config).toMatchObject({ deliveryMode: 'poll', notices: [] })
        await send()
        expect((await claim(other)).ids).toEqual([String(sms.rows[0]._id)])
      })

      // App 2.10.0 names its install only from the first heartbeat on
      it('serves a reinstalled app that connects without an install id', async () => {
        await gateway.updateDevice(
          String(device._id),
          { fcmToken: 'token-b', appVersionCode: 22 } as any,
          {},
        )
        const beat = () =>
          gateway.heartbeat(
            String(device._id),
            {
              installId: other,
              fcmToken: 'token-b',
              appVersionCode: 22,
              pullCapable: true,
            } as any,
            undefined,
            {},
          )
        await beat()
        const reply = await beat()
        expect(reply.config).toMatchObject({ deliveryMode: 'poll', notices: [] })
        await send()
        expect((await claim(other)).ids).toEqual([String(sms.rows[0]._id)])
      })

      it('hands a message to one of them only, when both count from the time with push', async () => {
        device.pushInstallId = other
        await send()
        expect((await claim(other)).ids).toEqual([String(sms.rows[0]._id)])
        // Not to the other one, also after the lease
        sms.rows[0].metadata.claimableAt = new Date(Date.now() - 1000)
        expect((await claim()).ids).toEqual([])
        // The next heartbeat of the owner ends it
        await heartbeat({ fcmToken: 'token' })
        await otherBeat()
        await send()
        expect((await claim(other)).data.map((row) => row.smsId)).not.toContain(
          String(sms.rows[1]._id),
        )
        expect((await claim()).ids).toEqual([String(sms.rows[1]._id)])
      })
    })

    describe('after push comes back', () => {
      const pushIsBack = () => {
        jest.spyOn(pushSwitch, 'pushIsOff').mockReturnValue(false)
      }

      it('collects a waiting message by a claim, and never pushes it', async () => {
        const row = message()
        await run([row])
        pushIsBack()
        await run([row])
        expect((await heartbeat({ fcmToken: 'token' })).config).toMatchObject({
          deliveryMode: 'push',
          pullEnabled: true,
        })
        expect((await claim()).ids).toEqual([String(row._id)])
        await expect(claim()).rejects.toMatchObject({ status: 403 })
      })

      it('gives a claimed message again after a lost reply, while its lease runs', async () => {
        const row = message()
        await run([row])
        await claim(INSTALL, 'c1')
        pushIsBack()
        expect((await claim(INSTALL, 'c1')).ids).toEqual([String(row._id)])
        expect(row.dispatchAttempts).toBe(1)
      })

      it('ends one that was not taken again in its lease as failed after 73 hours', async () => {
        const row = message()
        await run([row])
        await claim(INSTALL, 'c1')
        pushIsBack()
        const old = new Date(Date.now() - 74 * HOUR)
        Object.assign(row, { requestedAt: old, dispatchedAt: old, dispatchDueAt: old })
        row.metadata.claimableAt = new Date(old.getTime() + HOUR)
        await expect(claim(INSTALL, 'c1')).rejects.toMatchObject({ status: 403 })
        await run([row])
        expect(row.status).toBe('dispatched')
        await sweep.handlePendingSmsTimeout()
        expect(row).toMatchObject({ status: 'failed', errorCode: 'NO_STATUS_REPORT' })
      })
    })

    it('fails the messages of a build that cannot ask, with the reason', async () => {
      device.pullInfo = undefined
      device.appVersionCode = 18
      await expect(send()).rejects.toMatchObject({
        status: 400,
        response: { errorCode: 'PUSH_UNAVAILABLE' },
      })
      expect(await sendBulk()).toMatchObject({ success: false, failureCount: 1 })
      await run([message()])
      expect(sms.rows.map((row) => row.errorCode)).toEqual(
        Array(3).fill('PUSH_UNAVAILABLE'),
      )
    })

    it('fails a queued message of a deleted device', async () => {
      const row = message()
      devices.rows = []
      await run([row])
      expect(row).toMatchObject({
        status: 'failed',
        errorCode: 'DISPATCH_FAILED',
      })
    })
  })

  describe('a phone that does not come', () => {
    const age = (row: Row, hours: number) => {
      const at = new Date(Date.now() - hours * HOUR)
      Object.assign(row, { requestedAt: at, dispatchDueAt: at })
      row.metadata.claimableAt = at
    }

    it('keeps the message pending for as long as it can be claimed', async () => {
      const row = message()
      const batch = batches.seed({ _id: row.smsBatch, status: 'processing' })
      await run([row])
      for (const hours of [3, 71]) {
        age(row, hours)
        batch.createdAt = row.requestedAt
        await sweep.handlePendingSmsTimeout()
        expect(row.status).toBe('pending')
        expect(batch.status).toBe('processing')
      }
      expect((await claim()).ids).toEqual([String(row._id)])
    })

    it('looks at no message older than 8 days in the final sweep', async () => {
      const row = message()
      await run([row])
      age(row, 9 * 24)
      await sweep.handlePendingSmsTimeout()
      expect(row.status).toBe('pending')
    })

    it('makes a message pending again that the sweep gave up on before its turn', async () => {
      const row = message({ status: 'unknown', errorMessage: 'timeout' })
      await run([row])
      expect(row.status).toBe('pending')
      expect(row).not.toHaveProperty('errorMessage')
    })

    it('fails the message after 73 hours, also with the switch for rejected pushes off', async () => {
      const row = message()
      const rejected = message({ metadata: {} })
      await run([row])
      age(row, 74)
      age(rejected, 74)
      rejected.status = 'unknown'
      await sweep.handlePendingSmsTimeout()
      expect(row).toMatchObject({ status: 'failed', errorCode: 'SEND_TIMEOUT' })
      expect(webhooks.deliverNotification).toHaveBeenCalledTimes(1)
      expect(rejected.status).toBe('unknown')
      expect((await claim()).ids).toEqual([])
    })

    describe.each([1, 3])('after it took a message %s times', (attempts) => {
      let row: Row
      beforeEach(async () => {
        row = message()
        await run([row])
        for (let attempt = 0; attempt < attempts; attempt++) {
          row.metadata.claimableAt = new Date(Date.now() - 1000)
          expect((await claim()).ids).toHaveLength(1)
        }
        age(row, 74)
        row.status = 'unknown'
      })

      it('fails the message, reports it once and still accepts a late result', async () => {
        await sweep.handlePendingSmsTimeout()
        await sweep.handlePendingSmsTimeout()
        expect(row).toMatchObject({
          status: 'failed',
          errorCode: 'NO_STATUS_REPORT',
        })
        expect(webhooks.deliverNotification).toHaveBeenCalledTimes(1)
        expect(
          decideStatusReport(
            row as any,
            { status: 'sent', at: new Date() } as any,
          ),
        ).toMatchObject({ kind: 'apply', status: 'sent' })
      })

      it.each([
        [
          'is still leased',
          () => (row.metadata.claimableAt = new Date(Date.now() + HOUR)),
        ],
        [
          'is younger than 73 hours',
          () => (row.requestedAt = new Date(Date.now() - 72 * HOUR)),
        ],
        ['was pushed', () => (row.metadata.pushJob = 'run')],
        ['was interrupted on the phone', () => delete row.metadata.claimableAt],
        ['was sent', () => (row.status = 'sent')],
      ])('leaves a message alone that %s', async (_name, change) => {
        change()
        const { status } = row
        await sweep.handlePendingSmsTimeout()
        expect(row.status).toBe(status)
      })
    })

    it('loses its waiting messages when the device is disconnected', async () => {
      const row = message()
      await run([row])
      batchStatus.refresh.mockClear()
      await gateway.disconnectDevice(String(device._id), undefined, {
        installId: INSTALL,
      })
      expect(row).toMatchObject({
        status: 'failed',
        errorMessage: 'Device disconnected',
      })
      expect(batchStatus.refresh).toHaveBeenCalledWith([row.smsBatch])
      expect(device.pullInfo).not.toHaveProperty('pullCapable')
    })
  })

  describe('the website link in the notices of one device with two apps', () => {
    const PLAY = 'com.android.vending'
    const FILE = 'com.google.android.packageinstaller'
    const website = { installId: INSTALL, appPackage: 'com.vernu.sms' }
    const store = { installId: 'install-b', appPackage: 'com.example.both' }
    const version = { appVersionCode: 27, appVersionName: '2.12.0' }
    const beat = (phone: Row, installerPackage?: string) =>
      gateway.heartbeat(
        String(device._id),
        { ...version, installId: phone.installId, pullCapable: true, installerPackage } as any,
        undefined,
        phone,
      )
    const claimAs = (phone: Row) => {
      delete device.lastClaimAt
      return gateway.claimMessages(
        String(device._id),
        { installId: phone.installId } as any,
        phone,
      )
    }
    const links = ({ config }: { config?: any }) =>
      config.notices.filter((notice: Row) => notice.actionUrl).length
    const entry = (appPackage: string, installerPackage: string, hoursAgo: number) => ({
      versionCode: 27,
      versionName: '2.12.0',
      installSource: installerPackage === PLAY ? 'play_store' : 'apk',
      installerPackage,
      appPackage,
      firstSeenAt: new Date(Date.now() - hoursAgo * HOUR),
      seeded: false,
    })

    beforeEach(() => {
      process.env.LATEST_APP_VERSION_CODE = '28'
      process.env.STORE_AND_WEBSITE_PACKAGES = 'com.example.both'
      Object.assign(device, {
        appVersionName: '2.12.0',
        appVersionKey: `27|2.12.0|${FILE}`,
        appPackage: website.appPackage,
        installerPackage: FILE,
        appVersionHistory: [entry(website.appPackage, FILE, 48)],
      })
    })

    it.each(['0', '28'])(
      'goes to the website app and not to a store app that does not own the device, minimum %s',
      async (minimum) => {
        process.env.MIN_SUPPORTED_APP_VERSION_CODE = minimum
        const refused = await beat(store, PLAY)
        expect(refused.config.notices[0]).toEqual(REFUSED_NOTICE)
        expect(links(refused)).toBe(0)
        expect(links(await claimAs(store))).toBe(0)
        expect(device.appPackage).toBe(website.appPackage)
        expect(links(await beat(website, FILE))).toBe(1)
        expect(links(await claimAs(website))).toBe(1)
      },
    )

    // A claim reports no installer, and the stored one can be out of date
    it('goes to a copy from a file with its heartbeat, and to no copy with a claim', async () => {
      Object.assign(device, {
        ownerInstallId: store.installId,
        appPackage: store.appPackage,
        appVersionHistory: [
          entry(store.appPackage, FILE, 2),
          entry(store.appPackage, FILE, 1),
        ],
      })
      expect(links(await beat(store, FILE))).toBe(1)
      expect(links(await claimAs(store))).toBe(0)
      expect(links(await beat(store, PLAY))).toBe(0)
      expect(links(await beat(store))).toBe(0)
    })

    it.each([
      ['STORE_ONLY_PACKAGES', FILE],
      ['STORE_AND_WEBSITE_PACKAGES', PLAY],
    ])('does not go to a listed original app that names no package, %s', async (list, installer) => {
      process.env[list] = website.appPackage
      const unnamed = { installId: INSTALL }
      expect(links(await beat(unnamed, installer))).toBe(0)
      expect(links(await claimAs(unnamed))).toBe(0)
    })
  })

  describe('the move notice, from the stored and the calling app', () => {
    const NEW_APP = 'com.example.new'
    const oldApp = { installId: INSTALL }
    const newApp = { installId: 'install-b', appPackage: NEW_APP }
    const version = { appVersionCode: 27, appVersionName: '2.12.0' }
    const beat = (phone: Row) =>
      gateway.heartbeat(
        String(device._id),
        { ...version, installId: phone.installId, pullCapable: true, fcmToken: 'token' } as any,
        undefined,
        phone,
      )
    const claimAs = (phone: Row) =>
      gateway.claimMessages(String(device._id), { installId: phone.installId } as any, phone)
    const ids = ({ config }: { config?: any }) => config.notices.map((notice: Row) => notice.id)

    beforeEach(() => {
      setPlatformValues({
        newAppPackage: NEW_APP,
        moveNoticeEnabled: true,
        moveNoticeUrl: 'https://example.com/app',
      })
      device.fcmToken = 'token'
      device.configOverrides = { pullEnabled: true }
      // As in the schema, the package is read only when a query asks for it
      const findById = devices.findById
      devices.findById = ((id: unknown, projection?: unknown) =>
        findById(id).then((row: Row | null) => {
          if (row && !JSON.stringify(projection ?? '').includes('+appPackage')) delete row.appPackage
          return row
        })) as any
    })

    afterEach(() => setPlatformValues({}))

    it('goes to an old build with a heartbeat and with a claim', async () => {
      expect(ids(await beat(oldApp))).toEqual([MOVE_NOTICE_ID])
      expect(ids(await claimAs(oldApp))).toEqual([MOVE_NOTICE_ID])
    })

    it('does not go to the new app', async () => {
      Object.assign(device, { appPackage: NEW_APP, ownerInstallId: newApp.installId })
      expect(ids(await beat(newApp))).toEqual([])
      expect(ids(await claimAs(newApp))).toEqual([])
    })

    it('does not go to an old app that asks for a device stored with the new one', async () => {
      Object.assign(device, { appPackage: NEW_APP })
      expect(ids(await claimAs(oldApp))).toEqual([])
    })

    it('does not go to the new app that asks for a device stored with the old one', async () => {
      Object.assign(device, { ownerInstallId: newApp.installId })
      expect(ids(await claimAs(newApp))).toEqual([])
    })

    it('leaves a replaced old app with the moved notice alone', async () => {
      Object.assign(device, {
        appPackage: NEW_APP,
        replacedInstallAt: new Date(),
        replacingInstallId: newApp.installId,
      })
      expect((await beat(oldApp)).config.notices).toEqual([MOVED_NOTICE])
      expect((await claimAs(oldApp)).config.notices).toEqual([MOVED_NOTICE])
      expect(device.appPackage).toBe(NEW_APP)
    })
  })
})
