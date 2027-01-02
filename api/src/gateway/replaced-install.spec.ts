import { Types } from 'mongoose'
import { matches } from '../../test/in-memory-model'
import { GatewayService } from './gateway.service'
import { fleetDeviceConfig } from './device-config'
import {
  MOVED_NOTICE,
  MOVED_NOTICE_TEXT,
  callerInstallId,
  dropsReceivedSms,
  fromReplacedInstall,
  movedConfig,
} from './replaced-install'

jest.mock('firebase-admin', () => ({
  messaging: jest.fn().mockReturnValue({ sendEach: jest.fn() }),
}))

// A sign-in reconnect gives a device to a newer install. Every other install
// of the app on the phone keeps getting 2xx answers, but no longer sends,
// holds the push address, or stores a received SMS twice.

const USER_ID = new Types.ObjectId('665f1c2ab3d4e5f6a7b8c9a1')
const DEVICE_ID = '665f1c2ab3d4e5f6a7b8c9d0'
const KEY_ID = new Types.ObjectId('665f1c2ab3d4e5f6a7b8c9e1')
const LINK_ID = new Types.ObjectId('665f1c2ab3d4e5f6a7b8c9f1')
const NEW_INSTALL = 'install-new'
const OLD_INSTALL = 'install-old'
const REPLACED_AT = new Date('2026-12-01T00:00:00.000Z')

describe('replaced install rules', () => {
  it('reads the install id from the header, else from the body', () => {
    expect(callerInstallId({ installId: 'h1' }, { installId: 'b1' })).toBe('h1')
    expect(callerInstallId({}, { installId: ' b1 ' })).toBe('b1')
    expect(callerInstallId({}, {})).toBe('')
    expect(callerInstallId(undefined, null)).toBe('')
  })

  it('serves another install id, or none, as replaced once a newer install took the device', () => {
    const device = {
      replacedInstallAt: REPLACED_AT,
      replacingInstallId: NEW_INSTALL,
    }
    expect(fromReplacedInstall(device, OLD_INSTALL)).toBe(true)
    expect(fromReplacedInstall(device, '')).toBe(true)
    expect(fromReplacedInstall(device, NEW_INSTALL)).toBe(false)
  })

  it('never serves a sign-in key, or a device nobody took over, as replaced', () => {
    const device = {
      replacedInstallAt: REPLACED_AT,
      replacingInstallId: NEW_INSTALL,
    }
    expect(fromReplacedInstall(device, OLD_INSTALL, true)).toBe(false)
    expect(fromReplacedInstall({}, OLD_INSTALL)).toBe(false)
    expect(
      fromReplacedInstall({ replacingInstallId: NEW_INSTALL }, OLD_INSTALL),
    ).toBe(false)
    expect(fromReplacedInstall(null, OLD_INSTALL)).toBe(false)
  })

  it('always serves a sign-in key revoked by the takeover as replaced', () => {
    const device = {
      replacedInstallAt: REPLACED_AT,
      replacingInstallId: NEW_INSTALL,
    }
    expect(fromReplacedInstall(device, NEW_INSTALL, false, true)).toBe(true)
    expect(fromReplacedInstall(device, OLD_INSTALL, true, true)).toBe(true)
    expect(fromReplacedInstall({}, '', false, true)).toBe(true)
  })

  it('drops received SMS only after the newer install receives SMS itself', () => {
    expect(dropsReceivedSms({ replacedInstallAt: REPLACED_AT })).toBe(false)
    expect(dropsReceivedSms({ replacingInstallReceivesAt: REPLACED_AT })).toBe(
      true,
    )
  })

  it('gives a replaced install the moved notice and no other notice', () => {
    const config = movedConfig(fleetDeviceConfig())
    expect(config.notices).toEqual([
      {
        id: 'device-moved',
        level: 'info',
        text: 'This device now runs in the new textbee app. You can remove this app.',
        dismissible: false,
      },
    ])
    expect(MOVED_NOTICE.text).toBe(MOVED_NOTICE_TEXT)
    expect(MOVED_NOTICE).not.toHaveProperty('actionUrl')
  })
})

type Call = [string, ...unknown[]]

class Query implements PromiseLike<unknown> {
  constructor(private readonly value: () => unknown) {}
  lean() {
    return this
  }
  select() {
    return this
  }
  sort() {
    return this
  }
  exec() {
    return Promise.resolve(this.value())
  }
  then<A, B>(
    ok?: (value: unknown) => A | PromiseLike<A>,
    ko?: (reason: any) => B | PromiseLike<B>,
  ) {
    return Promise.resolve(this.value()).then(ok, ko)
  }
}

function model(
  calls: Call[],
  handlers: Record<string, (...args: any[]) => unknown> = {},
) {
  return new Proxy(
    {},
    {
      get: (_target, method: string) => {
        if (method === 'then') return undefined
        return (...args: unknown[]) => {
          calls.push([method, ...args])
          return new Query(() =>
            handlers[method] ? handlers[method](...args) : null,
          )
        }
      },
    },
  )
}

describe('a device that a newer install took over', () => {
  let deviceCalls: Call[]
  let smsCalls: Call[]
  let stored: Record<string, any>
  let link: Record<string, any> | null
  // What the link collection answers to an updateOne
  let linkWriteMatches: number
  // What the device collection answers to an updateOne
  let deviceUpdateMatches: number
  let linkCalls: Call[]
  let webhook: { deliverNotification: jest.Mock }
  let auth: { clearReplacedMark: jest.Mock }
  let service: GatewayService
  // What the SMS collection answers to exists
  let smsExists: unknown = null
  const env = { ...process.env }

  const build = () => {
    deviceCalls = []
    smsCalls = []
    linkCalls = []
    webhook = { deliverNotification: jest.fn().mockResolvedValue(undefined) }
    service = new GatewayService(
      model(deviceCalls, {
        findById: () => (stored ? { ...stored } : null),
        findByIdAndUpdate: () => ({ ...stored }),
        findOneAndUpdate: () => ({ ...stored }),
        updateOne: () => ({ matchedCount: deviceUpdateMatches }),
        countDocuments: () => 1,
      }) as any,
      model([]) as any,
      model(smsCalls, {
        countDocuments: () => 3,
        findOne: () => null,
        exists: () => smsExists,
        create: (doc) => ({ _id: new Types.ObjectId(), ...doc }),
      }) as any,
      model([]) as any,
      model([]) as any,
      (auth = {
        revokeOtherSignInKeys: jest.fn().mockResolvedValue(undefined),
        isKeyLive: jest.fn().mockResolvedValue(true),
        revokeAllOtherLinkKeys: jest.fn().mockResolvedValue(undefined),
        clearReplacedMark: jest.fn().mockResolvedValue(undefined),
      } as any),
      webhook as any,
      {
        getUserLimits: jest.fn(async () => ({ deviceLimit: -1 })),
        canPerformAction: jest.fn(async () => ({ overLimit: false })),
      } as any,
      { isQueueEnabled: () => false } as any,
      { markMilestone: jest.fn().mockResolvedValue(false) } as any,
      { refreshQuietly: jest.fn() } as any,
      { refresh: jest.fn().mockResolvedValue(undefined) } as any,
      model(linkCalls, {
        findOne: () => (link ? { ...link } : null),
        updateOne: () => ({ matchedCount: linkWriteMatches }),
      }) as any,
    )
  }

  beforeEach(() => {
    process.env = {
      ...env,
      DEVICE_LINK_SECRET: 'test-secret',
      PULL_ENABLED: 'true',
    }
    stored = {
      _id: new Types.ObjectId(DEVICE_ID),
      user: USER_ID,
      name: 'Shop phone',
      enabled: true,
      fcmToken: 'push-new',
      appVersionCode: 24,
      appVersionName: '2.12.0',
      appVersionInfo: { versionCode: 24, versionName: '2.12.0' },
      pullInfo: { pullCapable: true },
      lastHeartbeat: new Date(),
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      replacedInstallAt: REPLACED_AT,
      replacingInstallId: NEW_INSTALL,
    }
    link = null
    linkWriteMatches = 1
    deviceUpdateMatches = 1
    smsExists = null
    build()
  })

  afterEach(() => {
    process.env = { ...env }
  })

  const calls = (list: Call[], method: string) =>
    list.filter(([name]) => name === method)
  // The main write of a heartbeat or an update, guarded or not
  const lastWrite = () => {
    const call = [...deviceCalls]
      .reverse()
      .find(
        ([name]) => name === 'findByIdAndUpdate' || name === 'findOneAndUpdate',
      )
    return (call?.[2] as any)?.$set ?? call?.[2]
  }

  describe('the reconnect that replaces an install', () => {
    beforeEach(() => {
      delete stored.replacedInstallAt
      delete stored.replacingInstallId
      link = {
        _id: LINK_ID,
        status: 'delivered',
        deviceId: new Types.ObjectId(DEVICE_ID),
        user: USER_ID,
        action: 'reconnect',
      }
      build()
    })
    const signInKey = {
      _id: KEY_ID,
      linkedDevice: new Types.ObjectId(DEVICE_ID),
      deviceLink: LINK_ID,
    }
    const linkUpdates = () => calls(linkCalls, 'updateOne')
    const replaceWrites = () =>
      calls(deviceCalls, 'updateOne').filter(
        ([, , update]) => 'replacingInstallId' in ((update as any)?.$set ?? {}),
      )

    it('stores the time and the install that took the device over', async () => {
      await service.completeSignInConnect(DEVICE_ID, signInKey, {
        installId: NEW_INSTALL,
      })
      const [write] = replaceWrites()
      expect(write?.[1]).toEqual({
        _id: new Types.ObjectId(DEVICE_ID),
        apiKey: KEY_ID,
        replacingInstallId: { $ne: NEW_INSTALL },
      })
      expect((write?.[2] as any).$set).toEqual({
        replacedInstallAt: expect.any(Date),
        replacingInstallId: NEW_INSTALL,
      })
      expect((write?.[2] as any).$unset).toEqual({
        replacingInstallReceivesAt: 1,
        replacedInstallLastSeenAt: 1,
        replacedInstallPackage: 1,
      })
    })

    it('is written before the request completes, so a later update repeats a failed one', async () => {
      // The request was completed by another update meanwhile
      linkWriteMatches = 0
      await service.completeSignInConnect(DEVICE_ID, signInKey, {
        installId: NEW_INSTALL,
      })
      expect(replaceWrites()).toHaveLength(1)
    })

    it('keeps the request open when the takeover write matched no device', async () => {
      // The device names another key now, and has no takeover of this install
      deviceUpdateMatches = 0
      stored.replacingInstallId = OLD_INSTALL
      await service.completeSignInConnect(DEVICE_ID, signInKey, {
        installId: NEW_INSTALL,
      })
      expect(replaceWrites()).toHaveLength(1)
      expect(linkUpdates()).toEqual([])
    })

    it('completes a repeat of the same takeover', async () => {
      deviceUpdateMatches = 0
      stored.replacingInstallId = NEW_INSTALL
      await service.completeSignInConnect(DEVICE_ID, signInKey, {
        installId: NEW_INSTALL,
      })
      expect(linkUpdates()).toHaveLength(1)
    })

    it('stores nothing for a new device, or for a phone that sent no install id', async () => {
      link!.action = 'new'
      await service.completeSignInConnect(DEVICE_ID, signInKey, {
        installId: NEW_INSTALL,
      })
      link!.action = 'reconnect'
      await service.completeSignInConnect(DEVICE_ID, signInKey, {})
      expect(replaceWrites()).toEqual([])
    })
  })

  describe('heartbeat', () => {
    it('answers another install with the moved notice and stores only the time of the call', async () => {
      for (const phone of [{ installId: OLD_INSTALL }, {}]) {
        build()
        const answer = await service.heartbeat(
          DEVICE_ID,
          {
            fcmToken: 'push-old',
            appVersionCode: 21,
            appVersionName: '2.10.0',
            receiveSMSEnabled: true,
          } as any,
          KEY_ID,
          phone,
        )
        expect(answer).toMatchObject({
          success: true,
          fcmTokenUpdated: false,
          name: 'Shop phone',
          pendingCount: 0,
        })
        expect(answer.config.notices).toEqual([MOVED_NOTICE])
        expect(calls(deviceCalls, 'findByIdAndUpdate')).toEqual([])
        expect(calls(deviceCalls, 'findOneAndUpdate')).toEqual([])
        const writes = calls(deviceCalls, 'updateOne')
        expect(writes).toHaveLength(1)
        expect(writes[0][2]).toEqual({
          $set: {
            replacedInstallLastSeenAt: expect.any(Date),
            replacedInstallPackage: null,
          },
        })
        expect(calls(smsCalls, 'countDocuments')).toEqual([])
      }
    })

    it('stores the package that a replaced install names', async () => {
      await service.heartbeat(DEVICE_ID, {} as any, KEY_ID, {
        installId: OLD_INSTALL,
        appPackage: 'com.vernu.sms',
      })
      expect(calls(deviceCalls, 'updateOne')[0][2]).toEqual({
        $set: {
          replacedInstallLastSeenAt: expect.any(Date),
          replacedInstallPackage: 'com.vernu.sms',
        },
      })
    })

    it('treats a body install id as the caller on builds that send no header', async () => {
      const answer = await service.heartbeat(
        DEVICE_ID,
        { installId: OLD_INSTALL } as any,
        KEY_ID,
        {},
      )
      expect(answer.config.notices).toEqual([MOVED_NOTICE])
      build()
      const own = await service.heartbeat(
        DEVICE_ID,
        { installId: NEW_INSTALL } as any,
        KEY_ID,
        {},
      )
      expect(own.config.notices).not.toContainEqual(MOVED_NOTICE)
    })

    it('serves the install that took the device over as before', async () => {
      const answer = await service.heartbeat(
        DEVICE_ID,
        { fcmToken: 'push-newer' } as any,
        KEY_ID,
        { installId: NEW_INSTALL },
      )
      expect(answer.config.notices).not.toContainEqual(MOVED_NOTICE)
      expect(answer.pendingCount).toBe(3)
      expect(lastWrite()).toMatchObject({ fcmToken: 'push-newer' })
    })

    it('serves a sign-in key as before, even from another install', async () => {
      const answer = await service.heartbeat(
        DEVICE_ID,
        {} as any,
        KEY_ID,
        { installId: OLD_INSTALL },
        true,
      )
      expect(answer.config.notices).not.toContainEqual(MOVED_NOTICE)
    })

    it('records when the install that took the device over turns receiving on', async () => {
      const markWrites = () =>
        calls(deviceCalls, 'updateOne').filter(
          ([, , update]) =>
            'replacingInstallReceivesAt' in ((update as any)?.$set ?? {}),
        )
      await service.heartbeat(
        DEVICE_ID,
        { receiveSMSEnabled: true } as any,
        KEY_ID,
        {
          installId: NEW_INSTALL,
        },
      )
      // Bound to the takeover read, so a newer reconnect is not marked
      expect(markWrites()).toHaveLength(1)
      expect(markWrites()[0][1]).toEqual({
        _id: stored._id,
        replacedInstallAt: REPLACED_AT,
        replacingInstallId: NEW_INSTALL,
        replacingInstallReceivesAt: { $exists: false },
      })
      expect(lastWrite()).not.toHaveProperty('replacingInstallReceivesAt')

      build()
      await service.heartbeat(
        DEVICE_ID,
        { receiveSMSEnabled: false } as any,
        KEY_ID,
        {
          installId: NEW_INSTALL,
        },
      )
      expect(markWrites()).toEqual([])

      build()
      stored.replacingInstallReceivesAt = REPLACED_AT
      await service.heartbeat(
        DEVICE_ID,
        { receiveSMSEnabled: true } as any,
        KEY_ID,
        {
          installId: NEW_INSTALL,
        },
      )
      expect(markWrites()).toEqual([])
    })
  })

  describe('update', () => {
    it('stores no push address, owner, key or app version from another install', async () => {
      await service.updateDevice(
        DEVICE_ID,
        {
          fcmToken: 'push-old',
          installId: OLD_INSTALL,
          appVersionCode: 21,
          appVersionName: '2.10.0',
          installerPackage: '',
          name: 'Renamed',
        } as any,
        {
          requestKeyId: KEY_ID,
          phone: { installId: OLD_INSTALL, appPackage: 'com.example.old' },
        },
      )
      const set = lastWrite()
      expect(set).toMatchObject({ name: 'Renamed' })
      for (const field of [
        'fcmToken',
        'fcmTokenUpdatedAt',
        'pushInstallId',
        'ownerInstallId',
        'apiKey',
        'appVersionCode',
        'appVersionName',
        'appPackage',
      ]) {
        expect(set).not.toHaveProperty(field)
      }
      // No app version history write either
      expect(calls(deviceCalls, 'updateOne')).toEqual([])
    })

    it('does not let another install with an install id turn the device on or off', async () => {
      await service.updateDevice(DEVICE_ID, { enabled: false } as any, {
        requestKeyId: KEY_ID,
        phone: { installId: OLD_INSTALL },
      })
      expect(lastWrite()).not.toHaveProperty('enabled')
    })

    it('still lets the dashboard rename the device or turn it off', async () => {
      await service.updateDevice(DEVICE_ID, {
        name: 'Office',
        enabled: false,
      } as any)
      expect(lastWrite()).toMatchObject({ name: 'Office', enabled: false })
    })

    it('stores the push address of the install that took the device over', async () => {
      await service.updateDevice(DEVICE_ID, { fcmToken: 'push-newer' } as any, {
        phone: { installId: NEW_INSTALL },
      })
      expect(lastWrite()).toMatchObject({
        fcmToken: 'push-newer',
        ownerInstallId: NEW_INSTALL,
      })
    })
  })

  describe('message claims', () => {
    it('gives another install nothing to send and the moved notice', async () => {
      const answer = await service.claimMessages(
        DEVICE_ID,
        { installId: OLD_INSTALL } as any,
        {},
      )
      expect(answer).toMatchObject({ data: [], more: false })
      expect(answer.config.notices).toEqual([MOVED_NOTICE])
      expect(calls(deviceCalls, 'findOneAndUpdate')).toEqual([])
      expect(smsCalls).toEqual([])
    })

    it('gives another install nothing from the older pending endpoint', async () => {
      expect(await service.claimPendingMessages(DEVICE_ID, {})).toEqual([])
      expect(calls(deviceCalls, 'findOneAndUpdate')).toEqual([])
      expect(smsCalls).toEqual([])
    })
  })

  describe('received SMS', () => {
    const sms = {
      sender: '+15555550100',
      message: 'Hello',
      receivedAtInMillis: Date.now(),
    } as any

    it('stores the SMS of another install until the newer install receives SMS', async () => {
      const result = await service.receiveSMS(DEVICE_ID, sms, undefined, {})
      expect(result).toMatchObject({ type: 'RECEIVED', sender: '+15555550100' })
      expect(calls(smsCalls, 'create')).toHaveLength(1)
      expect(calls(deviceCalls, 'updateOne')).toEqual([])
    })

    it('stores the SMS of another install on a sign-in key, but does not count it as the newer install', async () => {
      await service.receiveSMS(
        DEVICE_ID,
        sms,
        undefined,
        { installId: OLD_INSTALL },
        true,
      )
      expect(calls(smsCalls, 'create')).toHaveLength(1)
      expect(calls(deviceCalls, 'updateOne')).toEqual([])
    })

    it('answers and drops the SMS of another install after that', async () => {
      stored.replacingInstallReceivesAt = REPLACED_AT
      for (const phone of [{ installId: OLD_INSTALL }, {}]) {
        expect(
          await service.receiveSMS(DEVICE_ID, sms, undefined, phone),
        ).toEqual({
          ignored: true,
          reason: 'replaced-install',
        })
      }
      // Answered before any check, so a bad body still gets a 2xx
      expect(
        await service.receiveSMS(
          DEVICE_ID,
          { sender: 1, message: 2 } as any,
          undefined,
          {},
        ),
      ).toEqual({ ignored: true, reason: 'replaced-install' })
      expect(smsCalls).toEqual([])
      expect(webhook.deliverNotification).not.toHaveBeenCalled()
    })

    it('records nothing for a bad or empty SMS of the install that took the device over', async () => {
      await expect(
        service.receiveSMS(
          DEVICE_ID,
          { sender: 1, message: 2 } as any,
          undefined,
          {
            installId: NEW_INSTALL,
          },
        ),
      ).rejects.toMatchObject({ status: 400 })
      await service.receiveSMS(DEVICE_ID, { ...sms, message: '' }, undefined, {
        installId: NEW_INSTALL,
      })
      expect(calls(deviceCalls, 'updateOne')).toEqual([])
    })

    it('records the first SMS of the install that took the device over, once', async () => {
      await service.receiveSMS(DEVICE_ID, sms, undefined, {
        installId: NEW_INSTALL,
      })
      const writes = calls(deviceCalls, 'updateOne')
      expect(writes).toHaveLength(1)
      // Bound to the takeover read, so a newer reconnect is not marked
      expect(writes[0][1]).toEqual({
        _id: stored._id,
        replacedInstallAt: REPLACED_AT,
        replacingInstallId: NEW_INSTALL,
        replacingInstallReceivesAt: { $exists: false },
      })
      expect(calls(smsCalls, 'create')).toHaveLength(1)

      build()
      stored.replacingInstallReceivesAt = REPLACED_AT
      await service.receiveSMS(DEVICE_ID, sms, undefined, {
        installId: NEW_INSTALL,
      })
      expect(calls(deviceCalls, 'updateOne')).toEqual([])
      expect(calls(smsCalls, 'create')).toHaveLength(1)
    })
  })

  // App builds that connected by sign-in hold a key the takeover revoked.
  // Every call with it is a replaced install, even one that names the
  // install id of the newer install.
  describe('a sign-in key revoked by the takeover', () => {
    const phone = { installId: NEW_INSTALL }
    const writes = () =>
      deviceCalls.filter(([name]) =>
        ['updateOne', 'updateMany', 'findByIdAndUpdate', 'findOneAndUpdate'].includes(name),
      )

    it('gets the moved notice on a heartbeat and stores only the time of the call', async () => {
      const answer = await service.heartbeat(
        DEVICE_ID,
        { fcmToken: 'push-old', receiveSMSEnabled: true } as any,
        KEY_ID,
        phone,
        false,
        true,
      )
      expect(answer).toMatchObject({ success: true, fcmTokenUpdated: false, pendingCount: 0 })
      expect(answer.config.notices).toEqual([MOVED_NOTICE])
      expect(writes()).toHaveLength(1)
      expect(writes()[0][2]).toEqual({
        $set: {
          replacedInstallLastSeenAt: expect.any(Date),
          replacedInstallPackage: null,
        },
      })
    })

    it('changes nothing on an update and answers the device', async () => {
      const answer = await service.updateDevice(
        DEVICE_ID,
        { fcmToken: 'push-old', enabled: false, name: 'Renamed', appVersionCode: 23 } as any,
        { requestKeyId: KEY_ID, phone, replacedKey: true },
      )
      expect(answer).toMatchObject({ _id: stored._id, name: 'Shop phone' })
      expect(writes()).toEqual([])
    })

    it('gets nothing to send from either claim endpoint', async () => {
      const answer = await service.claimMessages(DEVICE_ID, { installId: NEW_INSTALL } as any, phone, false, true)
      expect(answer).toMatchObject({ data: [], more: false })
      expect(answer.config.notices).toEqual([MOVED_NOTICE])
      expect(await service.claimPendingMessages(DEVICE_ID, phone, false, true)).toEqual([])
      expect(writes()).toEqual([])
      expect(smsCalls).toEqual([])
    })

    it('stores a received SMS until the newer install receives, without counting as it', async () => {
      const sms = { sender: '+15555550100', message: 'Hello', receivedAtInMillis: Date.now() } as any
      await service.receiveSMS(DEVICE_ID, sms, undefined, phone, false, true)
      expect(calls(smsCalls, 'create')).toHaveLength(1)
      // Only the received count, as for any stored SMS
      expect(writes()).toEqual([
        ['findByIdAndUpdate', DEVICE_ID, { $inc: { receivedSMSCount: 1 } }],
      ])

      build()
      stored.replacingInstallReceivesAt = REPLACED_AT
      expect(await service.receiveSMS(DEVICE_ID, sms, undefined, phone, false, true)).toEqual({
        ignored: true,
        reason: 'replaced-install',
      })
      expect(smsCalls).toEqual([])
    })

    // The key's own revoke time is the cutoff, not the device's latest takeover
    const key = { revokedAt: REPLACED_AT }

    it('reports a message of this device handed to it before its key was revoked', async () => {
      const smsId = String(new Types.ObjectId())
      smsExists = { _id: smsId }
      // Past the check, the usual path runs: here the message read finds nothing
      await expect(
        service.updateSMSStatus(DEVICE_ID, { smsId, status: 'sent' } as any, undefined, key),
      ).rejects.toMatchObject({ status: 404 })
      expect(calls(smsCalls, 'exists')[0][1]).toEqual({
        _id: new Types.ObjectId(smsId),
        device: stored._id,
        dispatchedAt: { $lte: REPLACED_AT },
        'metadata.handedTo': { $ne: NEW_INSTALL },
      })
      expect(smsCalls.map(([name]) => name)).toEqual(['exists', 'findById'])

      // What the filter accepts, read with the in-memory matcher
      const filter = calls(smsCalls, 'exists')[0][1] as Record<string, unknown>
      const _id = new Types.ObjectId(smsId)
      const device = stored._id
      const before = new Date(REPLACED_AT.getTime() - 1000)
      const after = new Date(REPLACED_AT.getTime() + 1000)
      expect(matches({ _id, device, dispatchedAt: before }, filter)).toBe(true)
      // The matcher reads dotted paths as flat keys
      expect(matches({ _id, device, dispatchedAt: before, 'metadata.handedTo': OLD_INSTALL }, filter)).toBe(true)
      expect(matches({ _id, device, status: 'pending' }, filter)).toBe(false)
      expect(matches({ _id, device, dispatchedAt: after }, filter)).toBe(false)
      expect(matches({ _id, device, dispatchedAt: before, 'metadata.handedTo': NEW_INSTALL }, filter)).toBe(false)
      expect(matches({ _id, device: new Types.ObjectId(), dispatchedAt: before }, filter)).toBe(false)
    })

    it('after takeovers A to B to C, the key of A cannot report a message B got in between', async () => {
      const t1 = new Date('2026-11-20T00:00:00.000Z')
      const t2 = REPLACED_AT
      // The device names the latest takeover: C at t2
      stored.replacedInstallAt = t2
      stored.replacingInstallId = 'install-c'
      const smsId = String(new Types.ObjectId())
      await service
        .updateSMSStatus(DEVICE_ID, { smsId, status: 'failed' } as any, undefined, { revokedAt: t1 })
        .catch(() => undefined)
      const filter = calls(smsCalls, 'exists')[0][1] as Record<string, unknown>
      const _id = new Types.ObjectId(smsId)
      const device = stored._id
      const between = new Date(t1.getTime() + 60_000)
      // Handed to B between t1 and t2: not the key of A's to report
      expect(matches({ _id, device, dispatchedAt: between, 'metadata.handedTo': 'install-b' }, filter)).toBe(false)
      // Handed to A before t1: still its own
      expect(matches({ _id, device, dispatchedAt: new Date(t1.getTime() - 60_000), 'metadata.handedTo': 'install-a' }, filter)).toBe(true)
    })

    it('leaves alone a message it cannot be shown to own, such as a pending one', async () => {
      // exists finds nothing: dispatched after the cutoff, handed to the
      // newer install, of another device, or still pending with no dispatchedAt
      const smsId = String(new Types.ObjectId())
      expect(
        await service.updateSMSStatus(DEVICE_ID, { smsId, status: 'failed' } as any, undefined, key),
      ).toEqual({ ignored: true, reason: 'replaced-install' })
      expect(smsCalls.map(([name]) => name)).toEqual(['exists'])

      // No revoke time on the key, or no message id: nothing is checked or changed
      smsCalls.length = 0
      smsExists = { _id: smsId }
      expect(
        await service.updateSMSStatus(DEVICE_ID, { smsId, status: 'sent' } as any, undefined, { revokedAt: null }),
      ).toEqual({ ignored: true, reason: 'replaced-install' })
      expect(
        await service.updateSMSStatus(DEVICE_ID, { smsId: 'bad', status: 'sent' } as any, undefined, key),
      ).toEqual({ ignored: true, reason: 'replaced-install' })
      expect(smsCalls).toEqual([])
    })

    it('changes nothing on a disconnect and answers as for any other install', async () => {
      expect(
        await service.disconnectDevice(
          DEVICE_ID,
          { _id: KEY_ID, source: 'device-link' },
          phone,
          true,
        ),
      ).toEqual({ disconnected: true })
      expect(writes()).toEqual([])
      // Its own mark ends: the old app is gone, so the key stops serving
      expect(auth.clearReplacedMark).toHaveBeenCalledWith(KEY_ID)
    })
  })
})
