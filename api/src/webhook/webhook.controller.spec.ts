import { Types } from 'mongoose'
import { WebhookController } from './webhook.controller'
import {
  WEBHOOK_ADDED_EMAIL,
  WEBHOOK_ADDRESS_CHANGED_EMAIL,
  WebhookAppConnectionService,
} from './webhook-app-connection.service'

const userId = new Types.ObjectId()
const appKey = {
  _id: new Types.ObjectId(),
  source: 'app-connection',
  name: 'Claude',
}
const otherAppKey = {
  _id: new Types.ObjectId(),
  source: 'app-connection',
  name: 'Cursor',
}
const ownKey = { _id: new Types.ObjectId(), name: 'my server' }
const phoneKey = {
  _id: new Types.ObjectId(),
  source: 'device-link',
  name: 'Pixel 8',
}
const keys: Array<{ _id: Types.ObjectId; source?: string; name: string }> = [
  appKey,
  otherAppKey,
  ownKey,
  phoneKey,
]

const doc = (fields: Record<string, unknown>) => {
  const json = {
    _id: 'w1',
    user: String(userId),
    deliveryUrl: 'https://example.com/hook?token=abc',
    events: ['MESSAGE_RECEIVED'],
    signingSecret: 'secret-that-is-long-enough',
    ...fields,
  }
  return { ...json, toJSON: () => ({ ...json }) }
}

describe('WebhookController', () => {
  let webhookService: any
  let apiKeyModel: any
  let mailService: any
  let appConnectionModel: any
  let connection: Record<string, unknown> | null
  let controller: WebhookController

  beforeEach(() => {
    webhookService = {
      findWebhooksForUser: jest
        .fn()
        .mockResolvedValue([doc({ _id: 'w1' }), doc({ _id: 'w2' })]),
      findOne: jest.fn().mockResolvedValue(doc({})),
      create: jest.fn(async ({ createdByApiKey }) => doc({ createdByApiKey })),
      update: jest.fn(async ({ updateWebhookDto }) =>
        doc({ ...updateWebhookDto }),
      ),
    }
    // Answers the lookup the way Mongo would: only app connection keys among the ids
    apiKeyModel = {
      find: jest.fn((filter: any) => ({
        lean: async () =>
          keys.filter(
            (key) =>
              key.source === filter.source &&
              filter._id.$in.some(
                (id: Types.ObjectId) => String(id) === String(key._id),
              ),
          ),
      })),
    }
    mailService = { sendTemplated: jest.fn().mockResolvedValue('sent') }
    connection = { appName: 'Claude', nameConfirmed: true, kind: 'known' }
    appConnectionModel = {
      findOne: jest.fn(() => ({ lean: async () => connection })),
    }
    controller = new WebhookController(
      webhookService,
      new WebhookAppConnectionService(
        apiKeyModel,
        appConnectionModel,
        mailService,
      ),
    )
  })

  const req = (apiKey?: Record<string, unknown>) => ({
    user: { _id: userId },
    ...(apiKey && { apiKey }),
  })
  const flush = () => new Promise((resolve) => setImmediate(resolve))

  it('adds signatureVersion 2 to every listed subscription', async () => {
    const { data } = await controller.getWebhooks(req())
    expect(data.map((item) => [item._id, item.signatureVersion])).toEqual([
      ['w1', 2],
      ['w2', 2],
    ])
  })

  it.each([
    ['get', (r: any) => controller.getWebhook(r, 'w1')],
    ['create', (r: any) => controller.createWebhook(r, {} as any)],
    ['update', (r: any) => controller.updateWebhook(r, 'w1', {} as any)],
  ])('adds signatureVersion 2 on %s', async (_name, call) => {
    const { data } = await call(req())
    expect(data).toMatchObject({ _id: 'w1', signatureVersion: 2 })
  })

  describe('signing secret', () => {
    it('is hidden from a connected app on list, get, create and update', async () => {
      const list = await controller.getWebhooks(req(appKey))
      const one = await controller.getWebhook(req(appKey), 'w1')
      const created = await controller.createWebhook(req(appKey), {} as any)
      const updated = await controller.updateWebhook(req(appKey), 'w1', {
        name: 'x',
      } as any)
      for (const item of [...list.data, one.data, created.data, updated.data]) {
        expect(item).not.toHaveProperty('signingSecret')
        expect(item.deliveryUrl).toBe('https://example.com/hook?token=abc')
      }
    })

    it.each([
      ['a dashboard session', undefined],
      ['an API key the user made', ownKey],
      ['a phone sign-in key', phoneKey],
    ])('is returned to %s as before', async (_name, apiKey) => {
      const list = await controller.getWebhooks(req(apiKey))
      const one = await controller.getWebhook(req(apiKey), 'w1')
      const created = await controller.createWebhook(req(apiKey), {} as any)
      const updated = await controller.updateWebhook(
        req(apiKey),
        'w1',
        {} as any,
      )
      for (const item of [...list.data, one.data, created.data, updated.data]) {
        expect(item.signingSecret).toBe('secret-that-is-long-enough')
      }
    })
  })

  describe('createdBy', () => {
    it('records the API key that created a webhook, for any key', async () => {
      await controller.createWebhook(req(ownKey), {} as any)
      await controller.createWebhook(req(appKey), {} as any)
      await controller.createWebhook(req(), {} as any)
      expect(
        webhookService.create.mock.calls.map(([args]) => args.createdByApiKey),
      ).toEqual([ownKey._id, appKey._id, undefined])
    })

    it('names the app only for webhooks a connected app created, to every caller', async () => {
      webhookService.findWebhooksForUser.mockResolvedValue([
        doc({ _id: 'w1', createdByApiKey: appKey._id }),
        doc({ _id: 'w2', createdByApiKey: ownKey._id }),
        doc({ _id: 'w3' }),
        doc({ _id: 'w4', createdByApiKey: otherAppKey._id }),
      ])
      for (const apiKey of [undefined, ownKey, appKey]) {
        const { data } = await controller.getWebhooks(req(apiKey))
        expect(data.map((item) => item.createdBy)).toEqual([
          { kind: 'app', name: 'Claude' },
          undefined,
          undefined,
          { kind: 'app', name: 'Cursor' },
        ])
        for (const item of data)
          expect(item).not.toHaveProperty('createdByApiKey')
      }
    })

    it('does not look up keys when no webhook has a creator', async () => {
      await controller.getWebhooks(req(ownKey))
      expect(apiKeyModel.find).not.toHaveBeenCalled()
    })

    it('names the app on the create response of a connected app', async () => {
      const { data } = await controller.createWebhook(req(appKey), {} as any)
      expect(data.createdBy).toEqual({ kind: 'app', name: 'Claude' })
    })
  })

  describe('owner email', () => {
    it('is sent when a connected app adds a webhook', async () => {
      await controller.createWebhook(req(appKey), {} as any)
      await flush()
      expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
      expect(mailService.sendTemplated).toHaveBeenCalledWith({
        key: WEBHOOK_ADDED_EMAIL,
        userId,
        vars: {
          appName: 'Claude',
          deliveryUrl: 'https://example.com/hook',
          events: 'MESSAGE_RECEIVED',
          webhooksUrl: expect.stringMatching(/\/dashboard\/webhooks$/),
        },
        meta: { webhookSubscriptionId: 'w1', apiKeyId: String(appKey._id) },
      })
    })

    it('is sent when a connected app changes a webhook address', async () => {
      await controller.updateWebhook(req(appKey), 'w1', {
        deliveryUrl: 'https://other.example.com/in',
      } as any)
      await flush()
      expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
      expect(mailService.sendTemplated.mock.calls[0][0]).toMatchObject({
        key: WEBHOOK_ADDRESS_CHANGED_EMAIL,
        vars: {
          appName: 'Claude',
          deliveryUrl: 'https://other.example.com/in',
        },
      })
    })

    it('is not sent when a connected app keeps the address or changes other fields', async () => {
      await controller.updateWebhook(req(appKey), 'w1', {
        deliveryUrl: 'https://example.com/hook?token=abc',
      } as any)
      await controller.updateWebhook(req(appKey), 'w1', {
        isActive: false,
        name: 'n',
      } as any)
      await flush()
      expect(mailService.sendTemplated).not.toHaveBeenCalled()
    })

    it.each([
      ['a dashboard session', undefined],
      ['an API key the user made', ownKey],
      ['a phone sign-in key', phoneKey],
    ])('is never sent for %s', async (_name, apiKey) => {
      await controller.createWebhook(req(apiKey), {} as any)
      await controller.updateWebhook(req(apiKey), 'w1', {
        deliveryUrl: 'https://other.example.com/in',
      } as any)
      await flush()
      expect(mailService.sendTemplated).not.toHaveBeenCalled()
      // Only a connected app's update reads the webhook first
      expect(webhookService.findOne).not.toHaveBeenCalled()
    })

    it('names the app like the app connected email does', async () => {
      connection = {
        appName: 'evil.example.com/login',
        nameConfirmed: false,
        claimedName: 'evil.example.com/login',
        kind: 'web',
      }
      await controller.createWebhook(
        req({ ...appKey, appConnection: new Types.ObjectId() }),
        {} as any,
      )
      await flush()
      expect(mailService.sendTemplated.mock.calls[0][0].vars.appName).toBe(
        'evil example com login (unconfirmed)',
      )
    })

    it('keeps the name of an app textbee knows as it is', async () => {
      connection = { appName: 'claude.ai', nameConfirmed: true, kind: 'known' }
      await controller.createWebhook(req(appKey), {} as any)
      await flush()
      expect(mailService.sendTemplated.mock.calls[0][0].vars.appName).toBe(
        'claude.ai',
      )
      expect(appConnectionModel.findOne.mock.calls[0][0]).toEqual({
        apiKey: appKey._id,
      })
    })

    it('cleans the key name when the connection record is gone', async () => {
      connection = null
      await controller.createWebhook(
        req({ ...appKey, name: 'my.app/x (unconfirmed)' }),
        {} as any,
      )
      await flush()
      expect(mailService.sendTemplated.mock.calls[0][0].vars.appName).toBe(
        'my app x (unconfirmed)',
      )
    })

    it('never fails the request when the email fails', async () => {
      mailService.sendTemplated.mockRejectedValue(new Error('smtp down'))
      const { data } = await controller.createWebhook(req(appKey), {} as any)
      await flush()
      expect(data._id).toBe('w1')
    })
  })
})
