import { HttpException, HttpStatus } from '@nestjs/common'
import * as crypto from 'crypto'
import axios from 'axios'
import * as dns from 'dns'
import {
  NOTIFICATION_DEVICE_FIELDS,
  WebhookService,
  redactDeliveryUrl,
} from './webhook.service'
import { DEVICE_HIDDEN_FIELDS } from '../gateway/schemas/device.schema'
import { WebhookEvent } from './webhook-event.enum'
import { ZAPIER_CLIENT_KEY } from '../app-connections/zapier-app'
import mongoose, { Types } from 'mongoose'

jest.mock('axios')
jest.mock('dns')
const mockedAxios = axios as jest.Mocked<typeof axios>
const mockedDnsLookup = dns.lookup as unknown as jest.Mock

const build = () => {
  const webhookSubscriptionModel: any = {
    findById: jest.fn(),
    findOne: jest.fn(),
    countDocuments: jest.fn(),
    create: jest.fn(),
    updateOne: jest.fn().mockResolvedValue(undefined),
  }
  const webhookNotificationModel: any = { findOneAndUpdate: jest.fn() }
  const billingService: any = {
    getUserLimits: jest.fn().mockResolvedValue({ webhookLimit: 5 }),
  }

  // Owns every id it is asked about unless a test says otherwise.
  const deviceModel: any = {
    countDocuments: jest
      .fn()
      .mockImplementation(async (filter) => filter._id.$in.length),
  }

  const webhookQueueService: any = {
    addZapierHookEndedJob: jest.fn().mockResolvedValue(undefined),
  }

  const service = new WebhookService(
    webhookSubscriptionModel,
    webhookNotificationModel,
    webhookQueueService,
    {} as any, // mailService
    {} as any, // usersService
    billingService,
    deviceModel,
  )

  return {
    service,
    webhookSubscriptionModel,
    webhookNotificationModel,
    billingService,
    deviceModel,
    webhookQueueService,
  }
}

describe('redactDeliveryUrl', () => {
  it('drops userinfo and the query string', () => {
    expect(redactDeliveryUrl('https://user:pass@example.com/hook?token=secret')).toBe(
      'https://example.com/hook',
    )
  })

  it('keeps origin and path when there is nothing sensitive', () => {
    expect(redactDeliveryUrl('https://example.com/hook')).toBe(
      'https://example.com/hook',
    )
  })

  it('returns a placeholder for an unparseable url', () => {
    expect(redactDeliveryUrl('not-a-url')).toBe('[unparseable url]')
  })

  it('returns an empty string for an empty url', () => {
    expect(redactDeliveryUrl('')).toBe('')
  })
})

describe('WebhookService', () => {
  beforeEach(() => jest.clearAllMocks())

  describe('validateDeliveryUrl (SSRF guard)', () => {
    const validate = (service: WebhookService, url: string) =>
      (service as any).validateDeliveryUrl(url)

    it('accepts a normal https URL', () => {
      const { service } = build()
      expect(() => validate(service, 'https://example.com/hook')).not.toThrow()
    })

    it.each([
      'ftp://example.com/hook',
      'file:///etc/passwd',
      'not-a-url',
    ])('rejects a non-http(s) or malformed URL: %s', (url) => {
      const { service } = build()
      expect(() => validate(service, url)).toThrow(HttpException)
    })

    it.each([
      'http://localhost/hook',
      'http://127.0.0.1/hook',
      'http://10.0.0.5/hook',
      'http://192.168.1.10/hook',
      'http://169.254.169.254/latest/meta-data', // cloud metadata IP
      'http://172.16.0.1/hook',
      'http://[::ffff:7f00:1]/hook', // hex IPv4-mapped loopback
      'http://[::ffff:127.0.0.1]/hook',
      'http://[fe81::1]/hook',
      'http://[febf::1]/hook',
      'http://0.0.0.0/hook',
      'http://224.0.0.1/hook',
    ])('rejects a private or loopback host: %s', (url) => {
      const { service } = build()
      expect(() => validate(service, url)).toThrow(HttpException)
    })
  })

  describe('isBlockedIpAddress', () => {
    const blocked = (service: WebhookService, ip: string) =>
      (service as any).isBlockedIpAddress(ip)

    it.each([
      '10.0.0.5',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '192.168.1.10',
      '100.64.0.1',
      '::1',
      'fe80::1',
      'fd00::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::ffff:a00:1',
      'fe81::1',
      'febf:ffff::1',
      'fc00::1',
      'fec0::1',
      'feff:ffff::1',
      '198.18.0.0',
      '198.19.255.255',
    ])('blocks private, loopback or link-local address: %s', (ip) => {
      const { service } = build()
      expect(blocked(service, ip)).toBe(true)
    })

    it.each([
      '8.8.8.8',
      '1.1.1.1',
      '93.184.216.34',
      '::ffff:808:808',
      'fe7f::1',
      '198.17.255.255',
      '198.20.0.0',
      '2606:4700::1',
      'example.com',
    ])(
      'allows a public address: %s',
      (ip) => {
        const { service } = build()
        expect(blocked(service, ip)).toBe(false)
      },
    )
  })

  describe('guardedLookup (connection-time DNS guard)', () => {
    const resolveTo = (addresses: { address: string; family: number }[]) =>
      mockedDnsLookup.mockImplementation((_host, _opts, cb) =>
        cb(null, addresses),
      )

    it('refuses a connection when the hostname resolves to a private address', (done) => {
      const { service } = build()
      resolveTo([{ address: '10.99.0.50', family: 4 }])
      ;(service as any).guardedLookup('internal.example.com', {}, (err: any) => {
        expect(err).toBeInstanceOf(Error)
        done()
      })
    })

    it('allows a connection when the hostname resolves to a public address', (done) => {
      const { service } = build()
      resolveTo([{ address: '93.184.216.34', family: 4 }])
      ;(service as any).guardedLookup(
        'example.com',
        {},
        (err: any, address: string, family: number) => {
          expect(err).toBeNull()
          expect(address).toBe('93.184.216.34')
          expect(family).toBe(4)
          done()
        },
      )
    })

    it('returns address records when the caller asks for all addresses', (done) => {
      const { service } = build()
      resolveTo([
        { address: '93.184.216.34', family: 4 },
        { address: '2606:2800:220:1::1', family: 6 },
      ])
      ;(service as any).guardedLookup(
        'example.com',
        { all: true },
        (err: any, addresses: { address: string; family: number }[]) => {
          expect(err).toBeNull()
          expect(addresses).toEqual([
            { address: '93.184.216.34', family: 4 },
            { address: '2606:2800:220:1::1', family: 6 },
          ])
          done()
        },
      )
    })

    it('refuses when any resolved address is private (rebinding across records)', (done) => {
      const { service } = build()
      resolveTo([
        { address: '93.184.216.34', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ])
      ;(service as any).guardedLookup('mixed.example.com', {}, (err: any) => {
        expect(err).toBeInstanceOf(Error)
        done()
      })
    })
  })

  describe('signing secret validation', () => {
    it('rejects a create with a secret shorter than 20 characters', async () => {
      const { service } = build()
      await expect(
        service.create({
          user: { _id: 'user_1' },
          createWebhookDto: {
            name: 'w',
            events: ['message.received'],
            deliveryUrl: 'https://example.com/hook',
            signingSecret: 'too-short',
          },
        }),
      ).rejects.toThrow(HttpException)
    })

    it('rejects an update that sets a secret shorter than 20 characters', async () => {
      const { service, webhookSubscriptionModel } = build()
      webhookSubscriptionModel.findOne.mockResolvedValue({
        signingSecret: 'a'.repeat(20),
        save: jest.fn(),
      })

      await expect(
        service.update({
          user: { _id: 'user_1' },
          webhookId: 'wh_1',
          updateWebhookDto: { signingSecret: 'short' },
        }),
      ).rejects.toThrow(HttpException)
    })
  })

  describe('own API address', () => {
    const ownUrl = 'https://api.textbee.dev/api/v1/gateway/send-sms'
    const user = { _id: 'user_1' }
    const update = async (stored: string, updateWebhookDto: any) => {
      const { service, webhookSubscriptionModel } = build()
      const doc: any = {
        deliveryUrl: stored,
        isActive: true,
        save: jest.fn().mockResolvedValue(undefined),
      }
      webhookSubscriptionModel.findOne.mockResolvedValue(doc)
      await service.update({ user, webhookId: 'wh_1', updateWebhookDto })
      return doc
    }

    it('is refused on create', async () => {
      const { service, webhookSubscriptionModel } = build()
      webhookSubscriptionModel.countDocuments.mockResolvedValue(0)

      await expect(
        service.create({
          user,
          createWebhookDto: {
            events: [WebhookEvent.MESSAGE_RECEIVED],
            deliveryUrl: ownUrl,
            signingSecret: 'a'.repeat(20),
          },
        }),
      ).rejects.toThrow("This is textbee's own address")
      expect(webhookSubscriptionModel.create).not.toHaveBeenCalled()
    })

    it('is refused when an update changes the address to it', async () => {
      await expect(
        update('https://example.com/hook', { deliveryUrl: ownUrl }),
      ).rejects.toThrow("This is textbee's own address")
    })

    it('does not stop other edits of a webhook that already has it', async () => {
      const doc = await update(ownUrl, { deliveryUrl: ownUrl, isActive: false })

      expect(doc.save).toHaveBeenCalled()
      expect(doc.isActive).toBe(false)
    })

    it('can be replaced', async () => {
      const doc = await update(ownUrl, {
        deliveryUrl: 'https://example.com/hook',
      })

      expect(doc.deliveryUrl).toBe('https://example.com/hook')
    })
  })

  describe('device filter', () => {
    const user = { _id: '507f1f77bcf86cd799439011' }
    const d1 = '664a9b8cd0e1f2a3b4c5d6e8'
    const d2 = '664a9b8cd0e1f2a3b4c5d6e9'
    const d3 = '664a9b8cd0e1f2a3b4c5d6ea'
    const createDto = {
      events: [WebhookEvent.MESSAGE_RECEIVED],
      deliveryUrl: 'https://example.com/hook',
      signingSecret: 'a'.repeat(20),
    }
    // `owned` overrides how many of the asked ids the account owns. It is set
    // before create runs, since the lookup starts synchronously.
    const createWith = (deviceIds: unknown, owned?: number) => {
      const built = build()
      built.webhookSubscriptionModel.countDocuments.mockResolvedValue(0)
      if (owned !== undefined) {
        built.deviceModel.countDocuments.mockResolvedValue(owned)
      }
      built.webhookSubscriptionModel.create.mockResolvedValue({ _id: 'wh_1' })
      const result = built.service.create({
        user,
        createWebhookDto: { ...createDto, deviceIds },
      })
      return { ...built, result }
    }

    it('stores the devices on create after checking the account owns them', async () => {
      const { result, webhookSubscriptionModel, deviceModel } = createWith([
        d1,
        d2,
      ])
      await result

      expect(deviceModel.countDocuments).toHaveBeenCalledWith({
        _id: { $in: [d1, d2] },
        user: user._id,
      })
      const created = webhookSubscriptionModel.create.mock.calls[0][0]
      expect(created.deviceIds.map(String)).toEqual([d1, d2])
    })

    it('stores no devices when none are given', async () => {
      const { result, webhookSubscriptionModel, deviceModel } =
        createWith(undefined)
      await result

      expect(deviceModel.countDocuments).not.toHaveBeenCalled()
      expect(webhookSubscriptionModel.create.mock.calls[0][0].deviceIds).toEqual(
        [],
      )
    })

    it('drops duplicate ids', async () => {
      const { result, webhookSubscriptionModel, deviceModel } = createWith([
        d1,
        d1,
        d1.toUpperCase(),
      ])
      await result

      expect(deviceModel.countDocuments).toHaveBeenCalledWith({
        _id: { $in: [d1] },
        user: user._id,
      })
      const created = webhookSubscriptionModel.create.mock.calls[0][0]
      expect(created.deviceIds.map(String)).toEqual([d1])
    })

    it('rejects a device that is not on the account', async () => {
      const { result, webhookSubscriptionModel } = createWith([d1, d2], 1)

      await expect(result).rejects.toMatchObject({ status: 404 })
      expect(webhookSubscriptionModel.create).not.toHaveBeenCalled()
    })

    it.each([
      ['a malformed id', ['not-an-id']],
      ['an operator object', [{ $ne: null }]],
      ['a number', [42]],
      ['an empty string', ['']],
      ['a string instead of a list', d1],
      ['more than 50 ids', Array.from({ length: 51 }, () => d1)],
    ])('rejects %s', async (_label, deviceIds) => {
      const { result, webhookSubscriptionModel, deviceModel } =
        createWith(deviceIds)

      await expect(result).rejects.toMatchObject({ status: 400 })
      expect(deviceModel.countDocuments).not.toHaveBeenCalled()
      expect(webhookSubscriptionModel.create).not.toHaveBeenCalled()
    })

    it('sets the devices on update', async () => {
      const { service, webhookSubscriptionModel, deviceModel } = build()
      const subscription: any = { deviceIds: [], save: jest.fn() }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await service.update({
        user,
        webhookId: 'wh_1',
        updateWebhookDto: { deviceIds: [d1, d2] },
      })

      expect(deviceModel.countDocuments).toHaveBeenCalledWith({
        _id: { $in: [d1, d2] },
        user: user._id,
      })
      expect(subscription.deviceIds.map(String)).toEqual([d1, d2])
      expect(subscription.save).toHaveBeenCalledTimes(1)
    })

    it('keeps a removed device without a lookup and checks only new ids', async () => {
      const { service, webhookSubscriptionModel, deviceModel } = build()
      // d1 was removed from the account since it was saved.
      const subscription: any = {
        deviceIds: [new Types.ObjectId(d1)],
        save: jest.fn(),
      }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await service.update({
        user,
        webhookId: 'wh_1',
        updateWebhookDto: { isActive: true, deviceIds: [d1, d3] },
      })

      expect(deviceModel.countDocuments).toHaveBeenCalledTimes(1)
      expect(deviceModel.countDocuments).toHaveBeenCalledWith({
        _id: { $in: [d3] },
        user: user._id,
      })
      expect(subscription.deviceIds.map(String)).toEqual([d1, d3])
      expect(subscription.save).toHaveBeenCalledTimes(1)
    })

    it('does no lookup when an update resends only kept devices', async () => {
      const { service, webhookSubscriptionModel, deviceModel } = build()
      const subscription: any = {
        deviceIds: [new Types.ObjectId(d1), new Types.ObjectId(d2)],
        save: jest.fn(),
      }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await service.update({
        user,
        webhookId: 'wh_1',
        updateWebhookDto: { deviceIds: [d2] },
      })

      expect(deviceModel.countDocuments).not.toHaveBeenCalled()
      expect(subscription.deviceIds.map(String)).toEqual([d2])
    })

    it('rejects a new device that is not on the account on update', async () => {
      const { service, webhookSubscriptionModel, deviceModel } = build()
      const subscription: any = { deviceIds: [], save: jest.fn() }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)
      deviceModel.countDocuments.mockResolvedValue(0)

      await expect(
        service.update({
          user,
          webhookId: 'wh_1',
          updateWebhookDto: { deviceIds: [d1] },
        }),
      ).rejects.toMatchObject({ status: 404 })
      expect(subscription.save).not.toHaveBeenCalled()
    })

    it.each([
      ['an empty list', []],
      ['null', null],
    ])('clears the devices with %s', async (_label, deviceIds) => {
      const { service, webhookSubscriptionModel, deviceModel } = build()
      const subscription: any = {
        deviceIds: [new Types.ObjectId(d1)],
        save: jest.fn(),
      }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await service.update({
        user,
        webhookId: 'wh_1',
        updateWebhookDto: { deviceIds },
      })

      expect(subscription.deviceIds).toEqual([])
      expect(deviceModel.countDocuments).not.toHaveBeenCalled()
      expect(subscription.save).toHaveBeenCalledTimes(1)
    })

    it('keeps the devices when an update does not mention them', async () => {
      const { service, webhookSubscriptionModel, deviceModel } = build()
      const kept = [new Types.ObjectId(d1)]
      const subscription: any = { deviceIds: kept, save: jest.fn() }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await service.update({
        user,
        webhookId: 'wh_1',
        updateWebhookDto: { isActive: true },
      })

      expect(subscription.deviceIds).toBe(kept)
      expect(deviceModel.countDocuments).not.toHaveBeenCalled()
    })

    it('checks the stored webhook before the change and saves only if it still holds', async () => {
      const { service, webhookSubscriptionModel } = build()
      const subscription: any = { isActive: true, save: jest.fn() }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)
      const seen: unknown[] = []
      const beforeChange = jest.fn(async (current: any) => {
        seen.push(current.isActive)
        return { isActive: true }
      })

      await service.update({
        user,
        webhookId: 'wh_1',
        updateWebhookDto: { isActive: true, name: 'n' },
        beforeChange,
      })

      expect(beforeChange).toHaveBeenCalledWith(subscription)
      expect(seen).toEqual([true])
      expect(subscription.$where).toEqual({ isActive: true })
      expect(subscription.save).toHaveBeenCalledTimes(1)
    })

    it('saves nothing when the check refuses', async () => {
      const { service, webhookSubscriptionModel } = build()
      const subscription: any = { isActive: false, save: jest.fn() }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)
      const refused = new HttpException('no', HttpStatus.FORBIDDEN)

      await expect(
        service.update({
          user,
          webhookId: 'wh_1',
          updateWebhookDto: { isActive: true },
          beforeChange: async () => {
            throw refused
          },
        }),
      ).rejects.toBe(refused)
      expect(subscription.isActive).toBe(false)
      expect(subscription.save).not.toHaveBeenCalled()
    })

    it.each([
      [
        'a filter miss',
        new mongoose.Error.DocumentNotFoundError(
          JSON.stringify({ _id: 'wh_1', isActive: true }),
        ),
      ],
      [
        'a version miss',
        new mongoose.Error.VersionError({ _doc: { _id: 'wh_1' } } as any, 0, [
          'events',
        ]),
      ],
    ])('answers 409 on %s at the save', async (_label, saveError) => {
      const { service, webhookSubscriptionModel } = build()
      const subscription: any = {
        isActive: true,
        save: jest.fn().mockRejectedValue(saveError),
      }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await expect(
        service.update({
          user,
          webhookId: 'wh_1',
          updateWebhookDto: {
            isActive: true,
            events: [WebhookEvent.MESSAGE_RECEIVED],
          },
          beforeChange: async () => ({ isActive: true }),
        }),
      ).rejects.toMatchObject({ status: 409 })
    })

    it('passes other save errors on unchanged', async () => {
      const { service, webhookSubscriptionModel } = build()
      const other = new Error('connection lost')
      const subscription: any = {
        isActive: true,
        save: jest.fn().mockRejectedValue(other),
      }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await expect(
        service.update({
          user,
          webhookId: 'wh_1',
          updateWebhookDto: { isActive: true },
          beforeChange: async () => ({ isActive: true }),
        }),
      ).rejects.toBe(other)
    })

    it('sets no save filter without a check', async () => {
      const { service, webhookSubscriptionModel } = build()
      const subscription: any = { isActive: false, save: jest.fn() }
      webhookSubscriptionModel.findOne.mockResolvedValue(subscription)

      await service.update({
        user,
        webhookId: 'wh_1',
        updateWebhookDto: { isActive: true },
      })

      expect(subscription.$where).toBeUndefined()
      expect(subscription.isActive).toBe(true)
    })

    describe('delivery', () => {
      const deliver = async (sms: Record<string, unknown>) => {
        const webhookSubscriptionModel: any = {
          find: jest.fn().mockResolvedValue([]),
        }
        const service = new WebhookService(
          webhookSubscriptionModel,
          {} as any,
          {} as any,
          {} as any,
          {} as any,
          {} as any,
          {} as any,
        )
        await service.deliverNotification({
          sms,
          user,
          event: WebhookEvent.MESSAGE_RECEIVED,
        })
        return webhookSubscriptionModel.find.mock.calls[0][0]
      }
      const unrestricted = [
        { deviceIds: { $exists: false } },
        { deviceIds: { $size: 0 } },
      ]

      it('matches unrestricted subscriptions and those listing the message device', async () => {
        const filter = await deliver({ _id: 's1', device: d1 })
        expect(filter.$or).toEqual([...unrestricted, { deviceIds: d1 }])
        expect(filter).toMatchObject({
          user: user._id,
          events: { $in: [WebhookEvent.MESSAGE_RECEIVED] },
          isActive: true,
        })
      })

      it('reads the id from a populated device', async () => {
        const filter = await deliver({ _id: 's1', device: { _id: d1 } })
        expect(filter.$or).toEqual([...unrestricted, { deviceIds: d1 }])
      })

      it('matches only unrestricted subscriptions when the message has no device', async () => {
        const filter = await deliver({ _id: 's1' })
        expect(filter.$or).toEqual(unrestricted)
      })
    })
  })

  describe('sendZapierHookEnded', () => {
    const url = 'https://hooks.zapier.com/hooks/standard/1/abc/'
    let log: jest.SpyInstance
    beforeEach(() => {
      log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    })
    afterEach(() => log.mockRestore())

    it('sends one DELETE through the guarded agents, with a timeout and no redirect', async () => {
      const { service } = build()
      mockedAxios.delete.mockResolvedValue({ status: 200, data: '' })
      await service.sendZapierHookEnded('ws_1', url)

      expect(mockedAxios.delete).toHaveBeenCalledTimes(1)
      const [sentTo, config] = mockedAxios.delete.mock.calls[0] as any
      expect(sentTo).toBe(url)
      expect(config).toMatchObject({ timeout: 10000, maxRedirects: 0, proxy: false })
      expect(config.signal).toBeInstanceOf(AbortSignal)
      expect(config.httpAgent).toBe((service as any).deliveryHttpAgent)
      expect(config.httpsAgent).toBe((service as any).deliveryHttpsAgent)
    })

    it.each([
      'http://hooks.zapier.com/hooks/standard/1/abc/',
      'https://hooks.zapier.com:8443/a',
      'https://hooks.zapier.com.example.com/a',
      'https://hooks.zapier.com@example.com/a',
      'https://evil-hooks.zapier.com/a',
      'https://a.hooks.zapier.com/a',
      'https://zapier.com/a',
      'https://example.com/hooks.zapier.com',
      'not a url',
    ])('sends nothing to %s', async (other) => {
      const { service } = build()
      await service.sendZapierHookEnded('ws_1', other)
      expect(mockedAxios.delete).not.toHaveBeenCalled()
    })

    it('does not throw or repeat when Zapier fails, and logs no address', async () => {
      const { service } = build()
      mockedAxios.delete.mockRejectedValueOnce(new Error('timeout'))
      await service.sendZapierHookEnded('ws_1', url)
      mockedAxios.delete.mockResolvedValueOnce({ status: 500, data: '' })
      await service.sendZapierHookEnded('ws_1', url)
      expect(mockedAxios.delete).toHaveBeenCalledTimes(2)
      expect(log).toHaveBeenCalledTimes(2)
      expect(JSON.stringify(log.mock.calls)).not.toContain('abc')
    })
  })

  describe('webhook subscription limit', () => {
    const createDto = {
      name: 'w',
      events: [WebhookEvent.MESSAGE_RECEIVED],
      deliveryUrl: 'https://example.com/hook',
      signingSecret: 'a'.repeat(20),
    }
    const user = { _id: '507f1f77bcf86cd799439011' }

    const setup = (limits: any, existingCount: number) => {
      const built = build()
      if (limits instanceof Error) {
        built.billingService.getUserLimits.mockRejectedValue(limits)
      } else {
        built.billingService.getUserLimits.mockResolvedValue(limits)
      }
      built.webhookSubscriptionModel.countDocuments.mockResolvedValue(
        existingCount,
      )
      built.webhookSubscriptionModel.create.mockResolvedValue({ _id: 'ws_new' })
      return built
    }

    const originalEnv = process.env.MAX_WEBHOOKS_PER_USER
    afterEach(() => {
      jest.restoreAllMocks()
      if (originalEnv === undefined) delete process.env.MAX_WEBHOOKS_PER_USER
      else process.env.MAX_WEBHOOKS_PER_USER = originalEnv
    })

    it('blocks a create at the limit with a 400 and a clear message', async () => {
      const { service, webhookSubscriptionModel } = setup({ webhookLimit: 10 }, 10)

      const error = await service
        .create({ user, createWebhookDto: createDto })
        .catch((e) => e)

      expect(error).toBeInstanceOf(HttpException)
      expect(error.getStatus()).toBe(400)
      expect(error.getResponse()).toMatchObject({
        message:
          'Your plan allows up to 10 webhook subscriptions and you have 10. Delete one, upgrade your plan, or contact support@textbee.dev for a higher limit.',
        hasReachedLimit: true,
        webhookLimit: 10,
        webhookCount: 10,
      })
      expect(webhookSubscriptionModel.create).not.toHaveBeenCalled()
    })

    it('allows a create below the limit', async () => {
      const { service, webhookSubscriptionModel, billingService } = setup(
        { webhookLimit: 10 },
        9,
      )

      await service.create({ user, createWebhookDto: createDto })

      expect(billingService.getUserLimits).toHaveBeenCalledWith(user._id)
      expect(webhookSubscriptionModel.countDocuments).toHaveBeenCalledWith({
        user: user._id,
        deletedAt: null,
      })
      expect(webhookSubscriptionModel.create).toHaveBeenCalledTimes(1)
    })

    it('stores the API key that created the webhook, and nothing without one', async () => {
      const { service, webhookSubscriptionModel } = setup({ webhookLimit: 10 }, 0)
      const keyId = new Types.ObjectId()

      await service.create({ user, createWebhookDto: createDto, createdByApiKey: keyId })
      await service.create({ user, createWebhookDto: createDto })

      const [[withKey], [withoutKey]] = webhookSubscriptionModel.create.mock.calls
      expect(withKey.createdByApiKey).toBe(keyId)
      expect(withoutKey).not.toHaveProperty('createdByApiKey')
    })

    it('does not cap the limit at 25', async () => {
      const { service, webhookSubscriptionModel } = setup({ webhookLimit: 100 }, 60)

      await service.create({ user, createWebhookDto: createDto })

      expect(webhookSubscriptionModel.create).toHaveBeenCalledTimes(1)
    })

    it('treats -1 as unlimited', async () => {
      const { service, webhookSubscriptionModel } = setup({ webhookLimit: -1 }, 500)

      await service.create({ user, createWebhookDto: createDto })

      expect(webhookSubscriptionModel.create).toHaveBeenCalledTimes(1)
    })

    it('returns 503 and creates nothing when the limit lookup fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined)
      const { service, webhookSubscriptionModel } = setup(new Error('db down'), 3)

      const error = await service
        .create({ user, createWebhookDto: createDto })
        .catch((e) => e)

      expect(error).toBeInstanceOf(HttpException)
      expect(error.getStatus()).toBe(503)
      expect(error.message).toBe('Could not check your webhook limit. Please try again.')
      expect(webhookSubscriptionModel.create).not.toHaveBeenCalled()
    })
  })

  describe('findWebhookNotificationsForUser', () => {
    const setup = () => {
      const built = build()
      built.webhookSubscriptionModel.distinct = jest
        .fn()
        .mockResolvedValue([new Types.ObjectId('664a9b8cd0e1f2a3b4c5d6e7')])
      built.webhookNotificationModel.countDocuments = jest
        .fn()
        .mockResolvedValue(0)
      built.webhookNotificationModel.aggregate = jest.fn().mockResolvedValue([])
      return built
    }

    it('removes signing secrets from each page', async () => {
      const { service, webhookNotificationModel } = setup()

      await service.findWebhookNotificationsForUser({ user: { _id: 'user_1' } })

      const pipeline = webhookNotificationModel.aggregate.mock.calls[0][0]
      expect(pipeline[pipeline.length - 1]).toEqual({
        $project: {
          'webhookSubscriptionData.signingSecret': 0,
          'webhookSubscriptionData.createdByClientKey': 0,
          'webhookSubscriptionData.appDeliveryUrl': 0,
          deviceRef: 0,
        },
      })
    })

    it('adds sim to the message of a delivery and leaves device events alone', async () => {
      const { service, webhookNotificationModel } = setup()
      webhookNotificationModel.aggregate.mockResolvedValue([
        { _id: 'n1', smsData: { simSlotIndex: 0, simUsed: { slotIndex: 1 } } },
        { _id: 'n2', event: 'DEVICE_OFFLINE' },
      ])

      const { data } = await service.findWebhookNotificationsForUser({
        user: { _id: 'user_1' },
      })

      expect(data).toEqual([
        {
          _id: 'n1',
          smsData: { sim: 1, simSlotIndex: 0, simUsed: { sim: 2, slotIndex: 1 } },
        },
        { _id: 'n2', event: 'DEVICE_OFFLINE' },
      ])
    })

    it('joins only the name, brand and model of the device', async () => {
      const { service, webhookNotificationModel } = setup()

      await service.findWebhookNotificationsForUser({ user: { _id: 'user_1' } })

      const pipeline = webhookNotificationModel.aggregate.mock.calls[0][0]
      const deviceLookup = pipeline.find(
        (stage: any) => stage.$lookup?.from === 'devices',
      ).$lookup
      expect(deviceLookup.as).toBe('deviceData')
      expect(deviceLookup.pipeline).toEqual([
        { $project: { _id: 0, name: 1, brand: 1, model: 1 } },
      ])
      // An inclusion projection: no other device field, hidden or new, comes through
      const kept = Object.entries(NOTIFICATION_DEVICE_FIELDS)
        .filter(([, include]) => include === 1)
        .map(([field]) => field)
      for (const field of DEVICE_HIDDEN_FIELDS) {
        expect(kept).not.toContain(field)
      }
    })

    it('pages before the lookups and counts with the same filter', async () => {
      const { service, webhookNotificationModel } = setup()
      webhookNotificationModel.countDocuments.mockResolvedValue(25)

      const result = await service.findWebhookNotificationsForUser({
        user: { _id: 'user_1' },
        page: 2,
        limit: 10,
        status: 'failed',
        deviceId: '664a9b8cd0e1f2a3b4c5d6e8',
      })

      const pipeline = webhookNotificationModel.aggregate.mock.calls[0][0]
      const stages = pipeline.map((stage: any) => Object.keys(stage)[0])
      expect(stages.slice(0, 5)).toEqual([
        '$match',
        '$sort',
        '$skip',
        '$limit',
        '$lookup',
      ])
      expect(pipeline[1].$sort).toEqual({ createdAt: -1, _id: -1 })
      expect(pipeline[2].$skip).toBe(10)

      const filter = webhookNotificationModel.countDocuments.mock.calls[0][0]
      expect(pipeline[0].$match).toBe(filter)
      expect(filter.deliveredAt).toBeNull()
      expect(filter.$or).toEqual([
        { deliveryAttemptAbortedAt: { $ne: null } },
        { deliveryAttemptCount: { $gte: 10 } },
      ])
      expect(String(filter['payload.deviceId'])).toBe('664a9b8cd0e1f2a3b4c5d6e8')
      expect(result.meta).toEqual({ page: 2, limit: 10, total: 25, totalPages: 3 })
    })

    it('returns an empty page for an unknown status without querying', async () => {
      const { service, webhookNotificationModel } = setup()

      const result = await service.findWebhookNotificationsForUser({
        user: { _id: 'user_1' },
        status: 'bogus',
      })

      expect(result).toEqual({
        data: [],
        meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
      })
      expect(webhookNotificationModel.aggregate).not.toHaveBeenCalled()
      expect(webhookNotificationModel.countDocuments).not.toHaveBeenCalled()
    })

    it('treats an inherited property name as an unknown status', async () => {
      const { service, webhookNotificationModel } = setup()

      const result = await service.findWebhookNotificationsForUser({
        user: { _id: 'user_1' },
        status: 'constructor',
      })

      expect(result.meta.total).toBe(0)
      expect(webhookNotificationModel.countDocuments).not.toHaveBeenCalled()
    })

    it('rejects an eventType that is not a known event name', async () => {
      const { service, webhookNotificationModel } = setup()

      for (const eventType of [{ $ne: null } as any, 'NOT_AN_EVENT']) {
        const error = await service
          .findWebhookNotificationsForUser({ user: { _id: 'user_1' }, eventType })
          .catch((e) => e)
        expect(error).toBeInstanceOf(HttpException)
        expect(error.getStatus()).toBe(400)
      }
      expect(webhookNotificationModel.countDocuments).not.toHaveBeenCalled()
    })
  })

  describe('attemptWebhookDelivery', () => {
    const activeSubscription = (overrides: Record<string, unknown> = {}) => ({
      _id: 'ws_1',
      isActive: true,
      deletedAt: null,
      deliveryUrl: 'https://example.com/hook',
      signingSecret: 'a-signing-secret-of-enough-length',
      ...overrides,
    })

    const notification = (): any => ({
      _id: 'wn_1',
      webhookSubscription: 'ws_1',
      payload: { hello: 'world' },
      deliveryAttemptCount: 0,
      save: jest.fn().mockResolvedValue(undefined),
    })

    it('signs the payload with HMAC-SHA256 of the signing secret', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const sub = activeSubscription()
      const notif = notification()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(sub)
      mockedAxios.post.mockResolvedValue({ status: 200, data: 'ok' })

      await service.attemptWebhookDelivery('wn_1')

      const expected = crypto
        .createHmac('sha256', sub.signingSecret)
        .update(JSON.stringify(notif.payload))
        .digest('hex')

      expect(mockedAxios.post).toHaveBeenCalledTimes(1)
      const [, , config] = mockedAxios.post.mock.calls[0]
      expect((config as any).headers['X-Signature']).toBe(expected)
    })

    describe('timestamped signature', () => {
      const deliver = async () => {
        const { service, webhookSubscriptionModel, webhookNotificationModel } =
          build()
        const sub = activeSubscription()
        const notif = notification()
        webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
        webhookSubscriptionModel.findById.mockResolvedValue(sub)
        mockedAxios.post.mockResolvedValue({ status: 200, data: 'ok' })

        await service.attemptWebhookDelivery('wn_1')

        const [, body, config] = mockedAxios.post.mock.calls[0]
        return { sub, notif, body, headers: (config as any).headers, config: config as any }
      }

      afterEach(() => jest.restoreAllMocks())

      it('sends X-Textbee-Timestamp and X-Textbee-Signature', async () => {
        jest
          .spyOn(Date, 'now')
          .mockReturnValue(Date.parse('2026-11-05T12:00:00.000Z'))
        const { headers } = await deliver()

        const t = String(Date.parse('2026-11-05T12:00:00.000Z') / 1000)
        expect(headers['X-Textbee-Timestamp']).toBe(t)
        expect(headers['X-Textbee-Signature']).toMatch(
          new RegExp(`^t=${t},v1=[0-9a-f]{64}$`),
        )
      })

      it('v1 is the HMAC-SHA256 of "<t>.<body>" with the signing secret', async () => {
        const { sub, body, headers } = await deliver()

        const [tPart, v1Part] = headers['X-Textbee-Signature'].split(',')
        const t = tPart.slice('t='.length)
        const v1 = v1Part.slice('v1='.length)
        const expected = crypto
          .createHmac('sha256', sub.signingSecret)
          .update(`${t}.${body}`)
          .digest('hex')

        expect(t).toBe(headers['X-Textbee-Timestamp'])
        expect(v1).toBe(expected)
      })

      it('keeps the legacy X-Signature as the HMAC of the body alone', async () => {
        const { sub, body, headers } = await deliver()

        expect(headers['X-Signature']).toBe(
          crypto
            .createHmac('sha256', sub.signingSecret)
            .update(body as string)
            .digest('hex'),
        )
      })

      it('posts the exact signed string as a JSON body', async () => {
        const { notif, body, headers, config } = await deliver()

        expect(typeof body).toBe('string')
        expect(body).toBe(JSON.stringify(notif.payload))
        expect(headers['Content-Type']).toBe('application/json')
        // axios must pass the string through without re-serializing it
        for (const transform of config.transformRequest) {
          expect(transform(body, {})).toBe(body)
        }
      })

      it('signs each attempt with a fresh timestamp', async () => {
        const now = jest
          .spyOn(Date, 'now')
          .mockReturnValue(Date.parse('2026-11-05T12:00:00.000Z'))
        const first = (await deliver()).headers['X-Textbee-Timestamp']
        mockedAxios.post.mockClear()
        now.mockReturnValue(Date.parse('2026-11-05T12:05:00.000Z'))
        const second = (await deliver()).headers['X-Textbee-Timestamp']

        expect(Number(second) - Number(first)).toBe(300)
      })
    })

    it('follows redirects through the guarded agents', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const notif = notification()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
      mockedAxios.post.mockResolvedValue({ status: 200, data: 'ok' })

      await service.attemptWebhookDelivery('wn_1')

      const [, , config] = mockedAxios.post.mock.calls[0]
      expect((config as any).maxRedirects).toBe(5)
      expect(typeof (config as any).beforeRedirect).toBe('function')
      expect((config as any).proxy).toBe(false)
      expect((config as any).httpAgent).toBe((service as any).deliveryHttpAgent)
      expect((config as any).httpsAgent).toBe((service as any).deliveryHttpsAgent)
    })

    it('produces a different signature when the secret differs', async () => {
      const payload = { hello: 'world' }
      const sig = (secret: string) =>
        crypto.createHmac('sha256', secret).update(JSON.stringify(payload)).digest('hex')
      expect(sig('a-signing-secret-of-enough-length')).not.toBe(
        sig('a-different-secret-of-enough-length'),
      )
    })

    it.each(['127.0.0.1', '::ffff:7f00:1', '10.0.0.5', 'localhost'])(
      'refuses a redirect hop to %s',
      async (hostname) => {
        const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
        webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notification())
        webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
        mockedAxios.post.mockResolvedValue({ status: 200, data: 'ok' })

        await service.attemptWebhookDelivery('wn_1')

        const [, , config] = mockedAxios.post.mock.calls[0]
        expect(() => (config as any).beforeRedirect({ hostname })).toThrow()
      },
    )

    it('allows a redirect hop to a public host', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notification())
      webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
      mockedAxios.post.mockResolvedValue({ status: 200, data: 'ok' })

      await service.attemptWebhookDelivery('wn_1')

      const [, , config] = mockedAxios.post.mock.calls[0]
      expect(() =>
        (config as any).beforeRedirect({ hostname: 'script.googleusercontent.com' }),
      ).not.toThrow()
    })

    it('classifies an unfollowed 3xx like a 4xx', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const notif = notification()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
      mockedAxios.post.mockRejectedValue({ response: { status: 302, data: '' } })

      await service.attemptWebhookDelivery('wn_1')

      expect(notif.errorType).toBe('non-retryable')
      expect(notif.httpStatusCode).toBe(302)
    })

    it.each([
      [0, false],
      [1, false],
      [2, true],
    ])(
      'retries a 4xx until the 3rd attempt (attempts before: %i, aborted: %s)',
      async (before, aborted) => {
        const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
        const notif = { ...notification(), deliveryAttemptCount: before }
        webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
        webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
        mockedAxios.post.mockRejectedValue({ response: { status: 404, data: 'nope' } })

        await service.attemptWebhookDelivery('wn_1')

        expect(notif.errorType).toBe('non-retryable')
        expect(notif.deliveryAttemptCount).toBe(before + 1)
        if (aborted) {
          expect(notif.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
          expect(notif.nextDeliveryAttemptAt).toBeUndefined()
        } else {
          expect(notif.deliveryAttemptAbortedAt).toBeUndefined()
          expect(notif.nextDeliveryAttemptAt).toBeInstanceOf(Date)
        }
      },
    )

    it.each([
      [2, false],
      [5, false],
      [6, true],
      // Retried under the older limit of 10
      [8, true],
    ])(
      'retries a 429 until the 7th attempt, on any webhook (attempts before: %i, aborted: %s)',
      async (before, aborted) => {
        const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
        const notif = { ...notification(), deliveryAttemptCount: before }
        webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
        webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
        mockedAxios.post.mockRejectedValue({ response: { status: 429, data: '' } })

        await service.attemptWebhookDelivery('wn_1')

        expect(notif.errorType).toBe('retryable')
        expect(!!notif.deliveryAttemptAbortedAt).toBe(aborted)
        expect(!!notif.nextDeliveryAttemptAt).toBe(!aborted)
      },
    )

    describe('410', () => {
      const deliver410 = async (
        subscription: Record<string, unknown>,
        { matchedCount = 1, before = 0 } = {},
      ) => {
        const built = build()
        const notif = { ...notification(), deliveryAttemptCount: before }
        built.webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
        built.webhookSubscriptionModel.findById.mockResolvedValue(
          activeSubscription(subscription),
        )
        built.webhookSubscriptionModel.updateOne.mockResolvedValue({ matchedCount })
        mockedAxios.post.mockRejectedValue({ response: { status: 410, data: '' } })
        await built.service.attemptWebhookDelivery('wn_1')
        const deletes = built.webhookSubscriptionModel.updateOne.mock.calls.filter(
          ([, update]: any) => update.$set?.deletedAt,
        )
        return { ...built, notif, deletes }
      }

      it('stops at once and deletes a webhook that a connected app added', async () => {
        const { notif, deletes, webhookQueueService } = await deliver410({
          createdByClientKey: ZAPIER_CLIENT_KEY,
          deliveryUrl: 'https://hooks.zapier.com/hooks/standard/1/a/',
        })
        expect(notif.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
        expect(notif.nextDeliveryAttemptAt).toBeUndefined()
        expect(notif.httpStatusCode).toBe(410)
        expect(deletes).toHaveLength(1)
        expect(deletes[0][0]).toEqual({
          _id: 'ws_1',
          deliveryUrl: 'https://hooks.zapier.com/hooks/standard/1/a/',
          deletedAt: null,
        })
        expect(deletes[0][1].$set.isActive).toBe(false)
        expect(deletes[0][1].$push.notes).toEqual({
          at: expect.any(Date),
          text: 'Deleted: the address answered 410 (gone).',
        })
        // Zapier said it is gone, so it needs no call
        expect(webhookQueueService.addZapierHookEndedJob).not.toHaveBeenCalled()
      })

      it('does the same for any other connected app', async () => {
        const { deletes } = await deliver410({ createdByClientKey: 'ck-claude' })
        expect(deletes).toHaveLength(1)
      })

      it.each([
        ['made in the dashboard', {}],
        ['made with a key, and no stored clientKey', { createdByApiKey: 'key_1' }],
        [
          'of an app whose address someone else set',
          {
            createdByClientKey: ZAPIER_CLIENT_KEY,
            appDeliveryUrl: 'https://hooks.zapier.com/hooks/standard/1/a/',
          },
        ],
      ])('retries and keeps a webhook %s, as any 4xx', async (_name, fields) => {
        const first = await deliver410(fields)
        expect(first.deletes).toHaveLength(0)
        expect(first.notif.deliveryAttemptAbortedAt).toBeUndefined()
        expect(first.notif.nextDeliveryAttemptAt).toBeInstanceOf(Date)

        const third = await deliver410(fields, { before: 2 })
        expect(third.deletes).toHaveLength(0)
        expect(third.notif.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
      })

      it('keeps retrying when the address changed since the delivery was sent', async () => {
        const { notif } = await deliver410(
          { createdByClientKey: 'ck-claude' },
          { matchedCount: 0 },
        )
        expect(notif.deliveryAttemptAbortedAt).toBeUndefined()
        expect(notif.nextDeliveryAttemptAt).toBeInstanceOf(Date)
      })

      it('still records the attempt when the delete fails', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
        const built = build()
        const notif = notification()
        built.webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
        built.webhookSubscriptionModel.findById.mockResolvedValue(
          activeSubscription({ createdByClientKey: 'ck-claude' }),
        )
        built.webhookSubscriptionModel.updateOne
          .mockRejectedValueOnce(new Error('database down'))
          .mockResolvedValue(undefined)
        mockedAxios.post.mockRejectedValue({ response: { status: 410, data: '' } })

        await built.service.attemptWebhookDelivery('wn_1')

        expect(notif.deliveryAttemptCount).toBe(1)
        expect(notif.nextDeliveryAttemptAt).toBeInstanceOf(Date)
        expect(notif.save).toHaveBeenCalled()
        error.mockRestore()
      })
    })

    it('still aborts a 5xx after the 10th attempt', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const notif = { ...notification(), deliveryAttemptCount: 9 }
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
      mockedAxios.post.mockRejectedValue({ response: { status: 503, data: '' } })

      await service.attemptWebhookDelivery('wn_1')

      expect(notif.errorType).toBe('retryable')
      expect(notif.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
    })

    it('does not deliver to a stored URL whose host is a private IP literal', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const notif = notification()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(
        activeSubscription({ deliveryUrl: 'http://[::ffff:7f00:1]:3001/' }),
      )

      await service.attemptWebhookDelivery('wn_1')

      expect(mockedAxios.post).not.toHaveBeenCalled()
      expect(notif.deliveredAt).toBeUndefined()
    })

    it('aborts delivery without calling axios when the subscription is inactive', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const notif = notification()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(
        activeSubscription({ isActive: false }),
      )

      await service.attemptWebhookDelivery('wn_1')

      expect(notif.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
      expect(notif.save).toHaveBeenCalledTimes(1)
      expect(mockedAxios.post).not.toHaveBeenCalled()
    })

    it('aborts delivery when the subscription has been soft-deleted', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const notif = notification()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(
        activeSubscription({ deletedAt: new Date() }),
      )

      await service.attemptWebhookDelivery('wn_1')

      expect(notif.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
      expect(mockedAxios.post).not.toHaveBeenCalled()
    })

    it('claims only a pending notification that is due', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notification())
      webhookSubscriptionModel.findById.mockResolvedValue(activeSubscription())
      mockedAxios.post.mockResolvedValue({ status: 200, data: 'ok' })

      await service.attemptWebhookDelivery('wn_1')

      const [filter, update] = webhookNotificationModel.findOneAndUpdate.mock.calls[0]
      expect(filter).toMatchObject({
        _id: 'wn_1',
        deliveredAt: null,
        deliveryAttemptAbortedAt: null,
      })
      expect(filter.$or).toEqual([
        { nextDeliveryAttemptAt: null },
        { nextDeliveryAttemptAt: { $lte: expect.any(Date) } },
      ])
      expect(update.$set.nextDeliveryAttemptAt.getTime()).toBeGreaterThan(Date.now())
    })

    it('sends nothing when the notification is already delivered or claimed', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(null)

      await service.attemptWebhookDelivery('wn_1')

      expect(webhookSubscriptionModel.findById).not.toHaveBeenCalled()
      expect(mockedAxios.post).not.toHaveBeenCalled()
    })

    it('aborts a notification whose subscription no longer exists', async () => {
      const { service, webhookSubscriptionModel, webhookNotificationModel } = build()
      const notif = notification()
      webhookNotificationModel.findOneAndUpdate.mockResolvedValue(notif)
      webhookSubscriptionModel.findById.mockResolvedValue(null)

      await service.attemptWebhookDelivery('wn_1')

      expect(notif.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
      expect(mockedAxios.post).not.toHaveBeenCalled()
    })
  })
})

describe('WebhookService repeated reports', () => {
  const setup = (notifiedSubscriptionIds: string[]) => {
    const webhookSubscriptionModel: any = {
      find: jest.fn().mockResolvedValue([
        { _id: 'ws_1', deliveryUrl: 'https://example.com/a' },
        { _id: 'ws_2', deliveryUrl: 'https://example.com/b' },
      ]),
    }
    const webhookNotificationModel: any = {
      distinct: jest.fn().mockResolvedValue(notifiedSubscriptionIds),
      create: jest.fn().mockResolvedValue({ _id: 'wn_new' }),
    }
    const webhookQueueService: any = {
      addWebhookDeliveryJob: jest.fn().mockResolvedValue(undefined),
    }
    const service = new WebhookService(
      webhookSubscriptionModel,
      webhookNotificationModel,
      webhookQueueService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    )
    return { service, webhookNotificationModel }
  }

  it('skips subscriptions already notified about this message and event', async () => {
    const { service, webhookNotificationModel } = setup(['ws_1'])

    await service.deliverNotification({
      sms: { _id: 's1', status: 'delivered' },
      user: { _id: 'u1' },
      event: 'MESSAGE_DELIVERED',
    })

    expect(webhookNotificationModel.distinct).toHaveBeenCalledWith('webhookSubscription', {
      sms: 's1',
      event: 'MESSAGE_DELIVERED',
      webhookSubscription: { $in: ['ws_1', 'ws_2'] },
      deliveryAttemptAbortedAt: null,
    })
    expect(webhookNotificationModel.create).toHaveBeenCalledTimes(1)
    expect(webhookNotificationModel.create.mock.calls[0][0].webhookSubscription).toBe('ws_2')
  })

  it('still sends every unknown-state report', async () => {
    const { service, webhookNotificationModel } = setup(['ws_1', 'ws_2'])

    await service.deliverNotification({
      sms: { _id: 's1', status: 'queued' },
      user: { _id: 'u1' },
      event: 'UNKNOWN_STATE',
    })

    expect(webhookNotificationModel.distinct).not.toHaveBeenCalled()
    expect(webhookNotificationModel.create).toHaveBeenCalledTimes(2)
  })

  it('leaves a notification due for retry when its job cannot be queued', async () => {
    const webhookSubscriptionModel: any = {
      find: jest.fn().mockResolvedValue([{ _id: 'ws_1', deliveryUrl: 'https://example.com/a' }]),
    }
    const webhookNotificationModel: any = {
      distinct: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ _id: 'wn_new' }),
      updateOne: jest.fn().mockResolvedValue(undefined),
    }
    const service = new WebhookService(
      webhookSubscriptionModel,
      webhookNotificationModel,
      { addWebhookDeliveryJob: jest.fn().mockRejectedValue(new Error('redis down')) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    )
    jest.spyOn(console, 'log').mockImplementation(() => undefined)

    await service.deliverNotification({
      sms: { _id: 's1', status: 'sent' },
      user: { _id: 'u1' },
      event: 'MESSAGE_SENT',
    })

    expect(webhookNotificationModel.updateOne).toHaveBeenCalledWith(
      { _id: 'wn_new' },
      { $set: { nextDeliveryAttemptAt: expect.any(Date) } },
    )
  })

  it('creates nothing when every subscription was already notified', async () => {
    const { service, webhookNotificationModel } = setup(['ws_1', 'ws_2'])

    await service.deliverNotification({
      sms: { _id: 's1', status: 'delivered' },
      user: { _id: 'u1' },
      event: 'MESSAGE_DELIVERED',
    })

    expect(webhookNotificationModel.create).not.toHaveBeenCalled()
  })
})

describe('WebhookService message payload', () => {
  const setup = () => {
    const webhookSubscriptionModel: any = {
      find: jest.fn().mockResolvedValue([
        { _id: 'ws_1', deliveryUrl: 'https://example.com/hook' },
      ]),
    }
    const webhookNotificationModel: any = {
      distinct: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ _id: 'wn_1' }),
    }
    const webhookQueueService: any = {
      addWebhookDeliveryJob: jest.fn().mockResolvedValue(undefined),
    }
    const service = new WebhookService(
      webhookSubscriptionModel,
      webhookNotificationModel,
      webhookQueueService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    )
    const payloadFor = async (sms: Record<string, unknown>, event: string) => {
      await service.deliverNotification({ sms, user: { _id: 'u1' }, event })
      return webhookNotificationModel.create.mock.calls[0][0].payload
    }
    return { payloadFor }
  }

  it('adds the SIM the phone reported', async () => {
    const payload = await setup().payloadFor(
      { _id: 's1', status: 'sent', simUsed: { subscriptionId: 19, slotIndex: 1 } },
      'MESSAGE_SENT',
    )

    expect(payload.simUsed).toEqual({ sim: 2, subscriptionId: 19, slotIndex: 1 })
  })

  it('passes every stored SIM detail through', async () => {
    const simUsed = {
      subscriptionId: 19,
      slotIndex: 1,
      carrierName: 'Smart',
      displayName: 'Work',
      countryIso: 'ph',
      mcc: '515',
      mnc: '03',
    }
    const payload = await setup().payloadFor(
      { _id: 's1', status: 'sent', simUsed },
      'MESSAGE_SENT',
    )

    expect(payload.simUsed).toEqual({ sim: 2, ...simUsed })
  })

  it('adds it to received messages too', async () => {
    const payload = await setup().payloadFor(
      { _id: 's1', sender: '+15550100', simUsed: { slotIndex: 0 } },
      'MESSAGE_RECEIVED',
    )

    expect(payload.simUsed).toEqual({ sim: 1, slotIndex: 0 })
  })

  it.each([
    'MESSAGE_RECEIVED',
    'MESSAGE_SENT',
    'MESSAGE_DELIVERED',
    'MESSAGE_FAILED',
    'UNKNOWN_STATE',
  ])('adds the stored contactNumber to %s and changes no other field', async (event) => {
    const sms = { _id: 's1', sender: '0555 555 0123', recipient: '0555 555 0123' }
    const before = await setup().payloadFor(sms, event)
    const after = await setup().payloadFor({ ...sms, contactNumber: '+15555550123' }, event)

    expect(before).not.toHaveProperty('contactNumber')
    expect(after).toEqual({
      ...before,
      contactNumber: '+15555550123',
      idempotencyKey: expect.any(String),
    })
  })

  it('leaves the payload unchanged when no SIM was reported', async () => {
    const payload = await setup().payloadFor(
      { _id: 's1', status: 'sent', simSubscriptionId: 19 },
      'MESSAGE_SENT',
    )

    expect(payload).not.toHaveProperty('simUsed')
  })
})

describe('WebhookService payload error text', () => {
  const payloadFor = async (sms: Record<string, unknown>) => {
    const webhookNotificationModel: any = {
      distinct: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ _id: 'wn_1' }),
    }
    const service = new WebhookService(
      {
        find: jest
          .fn()
          .mockResolvedValue([
            { _id: 'ws_1', deliveryUrl: 'https://example.com/hook' },
          ]),
      } as any,
      webhookNotificationModel,
      { addWebhookDeliveryJob: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    )
    await service.deliverNotification({ sms, user: { _id: 'u1' }, event: 'MESSAGE_FAILED' })
    return webhookNotificationModel.create.mock.calls[0][0].payload
  }

  it('sends the catalog text, the name and the phone text for a known code', async () => {
    const payload = await payloadFor({
      _id: 's1',
      status: 'failed',
      errorCode: '7',
      errorMessage: 'Short code not allowed on this carrier. Use a full phone number.',
      failedAt: new Date('2026-11-01T10:00:00Z'),
    })

    expect(payload.errorCode).toBe('7')
    expect(payload.errorName).toBe('SHORT_CODE_CANCELLED')
    expect(payload.errorMessage).toContain('Premium SMS access')
    expect(payload.deviceMessage).toBe(
      'Short code not allowed on this carrier. Use a full phone number.',
    )
    expect(payload.docsUrl).toBe(
      'https://textbee.dev/docs/sending-sms/sending-sms#short-codes',
    )
  })

  it('sends the stored text for an unknown code', async () => {
    const payload = await payloadFor({
      _id: 's1',
      status: 'failed',
      errorCode: '999',
      errorMessage: 'SmsManager.RESULT_SOMETHING_NEW',
      failedAt: new Date('2026-11-01T10:00:00Z'),
    })

    expect(payload.errorMessage).toBe('SmsManager.RESULT_SOMETHING_NEW')
    expect(payload).not.toHaveProperty('errorName')
    expect(payload).not.toHaveProperty('deviceMessage')
    expect(payload).not.toHaveProperty('docsUrl')
  })

  it('sends push text for a push failure', async () => {
    const payload = await payloadFor({
      _id: 's1',
      status: 'failed',
      errorCode: 'FCM_TOKEN_NOT_REGISTERED',
      errorMessage:
        'FCM_DELIVERY_FAILED: NotRegistered. The device token is invalid.',
      failedAt: new Date('2026-11-01T10:00:00Z'),
    })

    expect(payload.errorName).toBe('PUSH_TOKEN_NOT_REGISTERED')
    expect(payload.errorMessage).toContain('register it again')
    expect(payload).not.toHaveProperty('deviceMessage')
  })
})

describe('WebhookService auto-disable email', () => {
  const env = { ...process.env }

  afterEach(() => {
    process.env = { ...env }
  })

  const addZapierHookEndedJob = jest.fn().mockResolvedValue(undefined)

  // Runs the job for one failing webhook and returns the mails it sent
  const run = async (subscription: Record<string, unknown> = {}) => {
    const sendEmailFromTemplate = jest.fn().mockResolvedValue(undefined)
    const service = new WebhookService(
      {
        find: jest
          .fn()
          .mockResolvedValue([{ _id: 'ws_1', user: 'u1', ...subscription }]),
        updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
      } as any,
      {
        aggregate: jest
          .fn()
          .mockResolvedValueOnce([{ _id: 'ws_1', count: 1000 }])
          .mockResolvedValueOnce([]),
      } as any,
      { addZapierHookEndedJob } as any,
      { sendEmailFromTemplate } as any,
      {
        findOne: jest
          .fn()
          .mockResolvedValue({ _id: 'u1', email: 'sam@example.com' }),
      } as any,
      {} as any,
      {} as any,
    )

    await (service as any).disableSubscriptionsWithHighFailureRate()
    return sendEmailFromTemplate.mock.calls
  }

  it('links the button to the webhooks page', async () => {
    process.env.APP_PUBLIC_URL = 'https://app.example.com'
    delete process.env.ADMIN_EMAIL

    const mails = await run()

    expect(mails).toHaveLength(1)
    expect(mails[0][0].context.ctaUrl).toBe(
      'https://app.example.com/dashboard/webhooks',
    )
  })

  it('tells Zapier about a paused webhook of its app, and nobody else', async () => {
    delete process.env.ADMIN_EMAIL
    addZapierHookEndedJob.mockClear()
    const deliveryUrl = 'https://hooks.zapier.com/hooks/standard/1/abc/'

    await run({ deliveryUrl })
    await run({ deliveryUrl, createdByClientKey: 'ck-claude' })
    await run({
      deliveryUrl: 'https://example.com/hook',
      createdByClientKey: ZAPIER_CLIENT_KEY,
    })
    await run({
      deliveryUrl,
      createdByClientKey: ZAPIER_CLIENT_KEY,
      appDeliveryUrl: 'https://hooks.zapier.com/hooks/standard/1/app/',
    })
    expect(addZapierHookEndedJob).not.toHaveBeenCalled()

    await run({ deliveryUrl, createdByClientKey: ZAPIER_CLIENT_KEY })
    expect(addZapierHookEndedJob.mock.calls).toEqual([['ws_1', deliveryUrl]])
  })

  it('sends the owner of a Zapier webhook to Zapier, and nobody else', async () => {
    process.env.APP_PUBLIC_URL = 'https://app.example.com'
    delete process.env.ADMIN_EMAIL
    const deliveryUrl = 'https://hooks.zapier.com/hooks/standard/1/abc/'

    const [[zapier]] = await run({
      deliveryUrl,
      createdByClientKey: ZAPIER_CLIENT_KEY,
    })
    expect(zapier.context).toMatchObject({
      isZapier: true,
      ctaUrl: 'https://zapier.com/app/zaps',
      ctaLabel: 'Open your Zaps',
    })
    expect(zapier.context.preheader).toContain('in Zapier')

    // "Webhooks by Zapier", which the user added without the app
    const [[own]] = await run({ deliveryUrl })
    expect(own.context).toMatchObject({
      isZapier: false,
      ctaUrl: 'https://app.example.com/dashboard/webhooks',
      ctaLabel: 'Re-enable in dashboard',
    })
    expect(own.context.preheader).not.toContain('Zapier')
  })

  it('names only the host in both emails', async () => {
    process.env.ADMIN_EMAIL = 'admin@example.com'

    const mails = await run({
      deliveryUrl: 'https://u:userinfo@hooks.example.com/in/pathpart?k=querypart',
    })

    expect(mails.map(([mail]) => mail.template)).toEqual([
      'webhook-subscription-disabled',
      'webhook-auto-disable-admin-summary',
    ])
    expect(mails[0][0].context.deliveryHost).toBe('hooks.example.com')
    expect(mails[0][1].redactContextKeys).toEqual(['deliveryHost'])
    expect(mails[1][0].context.rows[0].deliveryHost).toBe('hooks.example.com')
    expect(JSON.stringify(mails)).not.toMatch(/userinfo|pathpart|querypart/)
  })

  it.each([
    ['https://n8n.example.com/webhook-test/a', true, false],
    ['https://api.textbee.dev/api/v1/webhooks', false, true],
    ['https://example.com/hook', false, false],
  ])('tells the template what is wrong with %s', async (url, n8n, own) => {
    delete process.env.ADMIN_EMAIL

    const [[mail]] = await run({ deliveryUrl: url })

    expect(mail.context).toMatchObject({ isN8nTest: n8n, isOwnApi: own })
  })
})

describe('WebhookService.deliverDeviceEvent', () => {
  const userId = new Types.ObjectId()
  const deviceId = new Types.ObjectId()
  const subscriptionId = new Types.ObjectId()
  const lastHeartbeat = new Date('2026-12-14T09:30:00Z')
  const occurredAt = new Date('2026-12-14T12:00:00Z')

  const setup = (subscriptions: any[]) => {
    const webhookSubscriptionModel: any = {
      find: jest.fn().mockResolvedValue(subscriptions),
    }
    const webhookNotificationModel: any = {
      create: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
      updateOne: jest.fn(() => ({ exec: jest.fn() })),
    }
    const webhookQueueService: any = {
      addWebhookDeliveryJob: jest.fn().mockResolvedValue(undefined),
    }
    const service = new WebhookService(
      webhookSubscriptionModel,
      webhookNotificationModel,
      webhookQueueService,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    )
    return {
      service,
      webhookSubscriptionModel,
      webhookNotificationModel,
      webhookQueueService,
    }
  }

  const deliver = (
    service: WebhookService,
    event:
      | WebhookEvent.DEVICE_OFFLINE
      | WebhookEvent.DEVICE_ONLINE = WebhookEvent.DEVICE_OFFLINE,
  ) =>
    service.deliverDeviceEvent({
      userId,
      event,
      deviceId,
      deviceName: 'Office (samsung SM-A346E)',
      lastHeartbeat,
      offlineSince: lastHeartbeat,
      occurredAt,
    })

  it('answers 0 when no subscription asks for the event', async () => {
    const { service } = setup([])

    await expect(deliver(service)).resolves.toBe(0)
  })

  it('finds the active subscriptions of the account for the event and device', async () => {
    const { service, webhookSubscriptionModel } = setup([])

    await deliver(service)

    expect(webhookSubscriptionModel.find).toHaveBeenCalledWith({
      user: userId,
      events: { $in: [WebhookEvent.DEVICE_OFFLINE] },
      isActive: true,
      deletedAt: null,
      $or: [
        { deviceIds: { $exists: false } },
        { deviceIds: { $size: 0 } },
        { deviceIds: { $in: [deviceId] } },
      ],
    })
  })

  it('stores the device payload, without an SMS, and queues it', async () => {
    const { service, webhookNotificationModel, webhookQueueService } = setup([
      { _id: subscriptionId, deliveryUrl: 'https://example.com/hook' },
    ])

    await deliver(service)

    const created = webhookNotificationModel.create.mock.calls[0][0]
    expect(created).not.toHaveProperty('sms')
    expect(created).toMatchObject({
      webhookSubscription: subscriptionId,
      event: WebhookEvent.DEVICE_OFFLINE,
      deliveryUrl: 'https://example.com/hook',
    })
    expect(created.payload).toEqual({
      webhookEvent: 'DEVICE_OFFLINE',
      event: 'DEVICE_OFFLINE',
      deviceId,
      deviceName: 'Office (samsung SM-A346E)',
      lastHeartbeat,
      offlineSince: lastHeartbeat,
      occurredAt,
      webhookSubscriptionId: subscriptionId,
      idempotencyKey: created.idempotencyKey,
    })
    expect(JSON.parse(JSON.stringify(created.payload)).deviceId).toBe(
      String(deviceId),
    )
    expect(webhookQueueService.addWebhookDeliveryJob).toHaveBeenCalledTimes(1)
  })

  it('sends DEVICE_ONLINE with its own event name', async () => {
    const { service, webhookNotificationModel } = setup([
      { _id: subscriptionId, deliveryUrl: 'https://example.com/hook' },
    ])

    await deliver(service, WebhookEvent.DEVICE_ONLINE)

    expect(
      webhookNotificationModel.create.mock.calls[0][0].payload,
    ).toMatchObject({
      webhookEvent: 'DEVICE_ONLINE',
      event: 'DEVICE_ONLINE',
    })
  })

  it('keeps going when one subscription fails', async () => {
    const { service, webhookNotificationModel } = setup([
      { _id: new Types.ObjectId(), deliveryUrl: 'https://a.example.com' },
      { _id: new Types.ObjectId(), deliveryUrl: 'https://b.example.com' },
    ])
    webhookNotificationModel.create
      .mockRejectedValueOnce(new Error('write failed'))
      .mockResolvedValueOnce({ _id: new Types.ObjectId() })
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)

    // Only the delivery that was stored counts
    await expect(deliver(service)).resolves.toBe(1)

    expect(webhookNotificationModel.create).toHaveBeenCalledTimes(2)
    log.mockRestore()
  })
})
