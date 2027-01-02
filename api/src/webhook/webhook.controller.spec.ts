import { Types } from 'mongoose'
import { WebhookController } from './webhook.controller'
import {
  SECRET_CHANGE_REFUSED,
  TURN_ON_REFUSED,
  WEBHOOK_ADDED_EMAIL,
  WEBHOOK_ADDRESS_CHANGED_EMAIL,
  WebhookAppConnectionService,
} from './webhook-app-connection.service'

const userId = new Types.ObjectId()
const otherUserId = new Types.ObjectId()
const claudeConnection = new Types.ObjectId()
const claudeReconnection = new Types.ObjectId()
const cursorConnection = new Types.ObjectId()
const foreignConnection = new Types.ObjectId()
const blankConnectionA = new Types.ObjectId()
const blankConnectionB = new Types.ObjectId()
const appKey = {
  _id: new Types.ObjectId(),
  user: userId,
  source: 'app-connection',
  name: 'Claude',
  appConnection: claudeConnection,
}
// Another key of the same connection
const reconnectedKey = {
  _id: new Types.ObjectId(),
  user: userId,
  source: 'app-connection',
  name: 'Claude',
  appConnection: claudeConnection,
}
// The same app after a new connect: a new connection with the same clientKey
const newConnectKey = {
  _id: new Types.ObjectId(),
  user: userId,
  source: 'app-connection',
  name: 'Claude',
  appConnection: claudeReconnection,
}
const otherAppKey = {
  _id: new Types.ObjectId(),
  user: userId,
  source: 'app-connection',
  name: 'Cursor',
  appConnection: cursorConnection,
}
// The same app on another account
const foreignAppKey = {
  _id: new Types.ObjectId(),
  user: otherUserId,
  source: 'app-connection',
  name: 'Claude',
  appConnection: foreignConnection,
}
// Two connections that both lack a clientKey
const blankKeyA = {
  _id: new Types.ObjectId(),
  user: userId,
  source: 'app-connection',
  name: 'App A',
  appConnection: blankConnectionA,
}
const blankKeyB = {
  _id: new Types.ObjectId(),
  user: userId,
  source: 'app-connection',
  name: 'App B',
  appConnection: blankConnectionB,
}
const ownKey = { _id: new Types.ObjectId(), name: 'my server' }
const phoneKey = {
  _id: new Types.ObjectId(),
  source: 'device-link',
  name: 'Pixel 8',
}
const keys: Array<{
  _id: Types.ObjectId
  user?: Types.ObjectId
  source?: string
  name: string
  appConnection?: Types.ObjectId
}> = [
  appKey,
  reconnectedKey,
  newConnectKey,
  otherAppKey,
  foreignAppKey,
  blankKeyA,
  blankKeyB,
  ownKey,
  phoneKey,
]
const connections = [
  {
    _id: claudeConnection,
    user: userId,
    clientKey: 'ck-claude',
    apiKey: appKey._id,
  },
  {
    _id: claudeReconnection,
    user: userId,
    clientKey: 'ck-claude',
    apiKey: newConnectKey._id,
  },
  {
    _id: cursorConnection,
    user: userId,
    clientKey: 'ck-cursor',
    apiKey: otherAppKey._id,
  },
  {
    _id: foreignConnection,
    user: otherUserId,
    clientKey: 'ck-claude',
    apiKey: foreignAppKey._id,
  },
  { _id: blankConnectionA, user: userId, clientKey: '', apiKey: blankKeyA._id },
  { _id: blankConnectionB, user: userId, clientKey: '', apiKey: blankKeyB._id },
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
  // The webhook as stored, and the filter each saved update carried
  let stored: Record<string, unknown>
  let saves: (Record<string, unknown> | undefined)[]

  beforeEach(() => {
    webhookService = {
      findWebhooksForUser: jest
        .fn()
        .mockResolvedValue([doc({ _id: 'w1' }), doc({ _id: 'w2' })]),
      findOne: jest.fn().mockResolvedValue(doc({})),
      create: jest.fn(async ({ createdByApiKey }) => doc({ createdByApiKey })),
      // Like the service: the check sees the stored webhook, then it saves
      update: jest.fn(async ({ updateWebhookDto, beforeChange }) => {
        const mustStillHold = beforeChange
          ? await beforeChange(stored)
          : undefined
        saves.push(mustStillHold)
        return doc({ ...updateWebhookDto })
      }),
    }
    stored = doc({ isActive: true })
    saves = []
    // Answers the lookup the way Mongo would: only app connection keys among the ids
    apiKeyModel = {
      find: jest.fn((filter: any) => ({
        lean: async () =>
          keys.filter(
            (key) =>
              key.source === filter.source &&
              String(key.user) === String(filter.user) &&
              filter._id.$in.some(
                (id: Types.ObjectId) => String(id) === String(key._id),
              ),
          ),
      })),
    }
    mailService = { sendTemplated: jest.fn().mockResolvedValue('sent') }
    connection = { appName: 'Claude', nameConfirmed: true, kind: 'known' }
    // Answers like Mongo: the account's connections by id, or by key
    appConnectionModel = {
      findOne: jest.fn(() => ({ lean: async () => connection })),
      find: jest.fn((filter: any) => ({
        lean: async () =>
          connections.filter(
            (row) =>
              String(row.user) === String(filter.user) &&
              filter.$or.some((clause: any) =>
                clause._id
                  ? clause._id.$in.some(
                      (id: any) => String(id) === String(row._id),
                    )
                  : String(clause.apiKey) === String(row.apiKey),
              ),
          ),
      })),
    }
    controller = new WebhookController(
      webhookService,
      new WebhookAppConnectionService(
        apiKeyModel,
        appConnectionModel,
        mailService,
        // No older webhooks: see webhook-connected-apps.spec.ts
        { find: () => ({ lean: async () => [] }) } as any,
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
        doc({ _id: 'w5', createdByApiKey: foreignAppKey._id }),
      ])
      for (const apiKey of [undefined, ownKey, appKey]) {
        const { data } = await controller.getWebhooks(req(apiKey))
        expect(data.map((item) => item.createdBy)).toEqual([
          { kind: 'app', name: 'Claude' },
          undefined,
          undefined,
          { kind: 'app', name: 'Cursor' },
          // A key of another account never names an app here
          undefined,
        ])
        for (const item of data)
          expect(item).not.toHaveProperty('createdByApiKey')
      }
    })

    it('looks up creator keys of this account only', async () => {
      webhookService.findWebhooksForUser.mockResolvedValue([
        doc({ _id: 'w1', createdByApiKey: appKey._id }),
      ])
      await controller.getWebhooks(req())
      expect(apiKeyModel.find.mock.calls[0][0]).toMatchObject({
        user: userId,
        source: 'app-connection',
      })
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

  describe('delivery address for connected apps', () => {
    const fullUrl = 'https://example.com/hook?token=abc'
    beforeEach(() => {
      webhookService.findWebhooksForUser.mockResolvedValue([
        doc({ _id: 'mine', createdByApiKey: appKey._id }),
        doc({ _id: 'reconnect', createdByApiKey: reconnectedKey._id }),
        doc({ _id: 'new-connect', createdByApiKey: newConnectKey._id }),
        doc({ _id: 'other-app', createdByApiKey: otherAppKey._id }),
        doc({ _id: 'own-key', createdByApiKey: ownKey._id }),
        doc({
          _id: 'dashboard',
          deliveryUrl: 'https://hooks.example.com:8443/in/abc?k=1',
        }),
      ])
    })

    it('shows the full address only on webhooks the same app added', async () => {
      const { data } = await controller.getWebhooks(req(appKey))
      expect(
        data.map((item) => [
          item._id,
          item.deliveryUrl,
          item.deliveryUrlHidden,
        ]),
      ).toEqual([
        ['mine', fullUrl, undefined],
        ['reconnect', fullUrl, undefined],
        ['new-connect', fullUrl, undefined],
        ['other-app', 'https://example.com', true],
        ['own-key', 'https://example.com', true],
        ['dashboard', 'https://hooks.example.com:8443', true],
      ])
    })

    it('hides the address on get and update of a webhook the app did not add', async () => {
      const one = await controller.getWebhook(req(appKey), 'w1')
      const updated = await controller.updateWebhook(req(appKey), 'w1', {
        name: 'x',
      } as any)
      for (const item of [one.data, updated.data]) {
        expect(item.deliveryUrl).toBe('https://example.com')
        expect(item.deliveryUrlHidden).toBe(true)
      }
    })

    it('shows the full address of a webhook the app just created', async () => {
      const { data } = await controller.createWebhook(req(appKey), {} as any)
      expect(data.deliveryUrl).toBe(fullUrl)
      expect(data).not.toHaveProperty('deliveryUrlHidden')
    })

    it.each([
      ['a dashboard session', undefined],
      ['an API key the user made', ownKey],
      ['a phone sign-in key', phoneKey],
    ])('shows every full address to %s', async (_name, apiKey) => {
      const { data } = await controller.getWebhooks(req(apiKey))
      for (const item of data) {
        expect(item.deliveryUrl).toMatch(/\?/)
        expect(item).not.toHaveProperty('deliveryUrlHidden')
      }
    })
  })

  describe('changes a connected app may make only on webhooks it added', () => {
    const refusal = async (
      apiKey: Record<string, unknown>,
      webhook: Record<string, unknown>,
      update: Record<string, unknown>,
    ) => {
      stored = doc(webhook)
      try {
        await controller.updateWebhook(req(apiKey), 'w1', update as any)
        return null
      } catch (error) {
        return { status: error.getStatus(), body: error.getResponse() }
      }
    }
    const secret = { signingSecret: 'a-new-secret-that-is-long-enough' }

    it('refuses a new signing secret on a webhook it did not add', async () => {
      for (const webhook of [
        {},
        { createdByApiKey: otherAppKey._id },
        { createdByApiKey: ownKey._id },
        { createdByApiKey: foreignAppKey._id },
      ]) {
        expect(await refusal(appKey, webhook, secret)).toEqual({
          status: 403,
          body: { error: SECRET_CHANGE_REFUSED, code: 'KEY_SCOPE' },
        })
      }
      expect(saves).toEqual([])
    })

    it('allows a new signing secret on its own webhook, also after a reconnect', async () => {
      expect(
        await refusal(appKey, { createdByApiKey: appKey._id }, secret),
      ).toBeNull()
      expect(
        await refusal(reconnectedKey, { createdByApiKey: appKey._id }, secret),
      ).toBeNull()
      expect(saves).toEqual([undefined, undefined])
    })

    it('refuses turning on a webhook it did not add', async () => {
      expect(
        await refusal(
          appKey,
          { isActive: false, createdByApiKey: otherAppKey._id },
          { isActive: true },
        ),
      ).toEqual({
        status: 403,
        body: { error: TURN_ON_REFUSED, code: 'KEY_SCOPE' },
      })
    })

    it.each([['true'], [1], ['yes'], [null]])(
      'treats isActive %p as turning on a webhook it did not add',
      async (value) => {
        expect(
          await refusal(
            appKey,
            { isActive: false, createdByApiKey: otherAppKey._id },
            { isActive: value },
          ),
        ).toEqual({
          status: 403,
          body: { error: TURN_ON_REFUSED, code: 'KEY_SCOPE' },
        })
      },
    )

    it.each([[null], [undefined], ['true']])(
      'treats a stored isActive of %p as off',
      async (storedValue) => {
        expect(
          await refusal(
            appKey,
            { isActive: storedValue, createdByApiKey: otherAppKey._id },
            { isActive: true },
          ),
        ).toEqual({
          status: 403,
          body: { error: TURN_ON_REFUSED, code: 'KEY_SCOPE' },
        })
        expect(saves).toEqual([])
      },
    )

    it('keeps a webhook it did not add on only if it is still on at the save', async () => {
      for (const value of [true, null]) {
        expect(
          await refusal(
            appKey,
            { isActive: true, createdByApiKey: otherAppKey._id },
            { isActive: value },
          ),
        ).toBeNull()
      }
      expect(saves).toEqual([{ isActive: true }, { isActive: true }])
    })

    it('saves its own webhooks and turn-offs with no extra condition', async () => {
      expect(
        await refusal(
          appKey,
          { isActive: false, createdByApiKey: appKey._id },
          { isActive: true },
        ),
      ).toBeNull()
      expect(
        await refusal(
          appKey,
          { isActive: true, createdByApiKey: otherAppKey._id },
          { isActive: false, name: 'n' },
        ),
      ).toBeNull()
      expect(saves).toEqual([undefined, undefined])
    })

    it('keeps its webhooks after a new connect from the same app', async () => {
      expect(
        await refusal(
          newConnectKey,
          { isActive: false, createdByApiKey: appKey._id },
          { ...secret, isActive: true },
        ),
      ).toBeNull()
    })

    it('does not own webhooks of an app with another clientKey or none', async () => {
      for (const [caller, creator] of [
        [otherAppKey, appKey],
        [newConnectKey, otherAppKey],
        [blankKeyA, blankKeyB],
      ]) {
        expect(
          await refusal(caller, { createdByApiKey: creator._id }, secret),
        ).toEqual({
          status: 403,
          body: { error: SECRET_CHANGE_REFUSED, code: 'KEY_SCOPE' },
        })
      }
    })

    it('finds the caller connection by key id only when the key has one', async () => {
      const keyWithoutConnection = {
        _id: newConnectKey._id,
        user: userId,
        source: 'app-connection',
        name: 'Claude',
      }
      expect(
        await refusal(
          keyWithoutConnection,
          { createdByApiKey: appKey._id },
          secret,
        ),
      ).toBeNull()
      expect(appConnectionModel.find.mock.calls.at(-1)[0].$or).toContainEqual({
        apiKey: newConnectKey._id,
      })

      appConnectionModel.find.mockClear()
      const keyWithoutIds = {
        user: userId,
        source: 'app-connection',
        name: 'Claude',
      }
      expect(
        await refusal(keyWithoutIds, { createdByApiKey: appKey._id }, secret),
      ).toEqual({
        status: 403,
        body: { error: SECRET_CHANGE_REFUSED, code: 'KEY_SCOPE' },
      })
      for (const [filter] of appConnectionModel.find.mock.calls) {
        expect(filter.$or).not.toContainEqual({ apiKey: undefined })
        expect(filter.$or.some((clause: any) => 'apiKey' in clause)).toBe(false)
      }
    })

    it('never owns a webhook made by a key of another account', async () => {
      expect(
        await refusal(appKey, { createdByApiKey: foreignAppKey._id }, secret),
      ).toEqual({
        status: 403,
        body: { error: SECRET_CHANGE_REFUSED, code: 'KEY_SCOPE' },
      })
      for (const call of appConnectionModel.find.mock.calls) {
        expect(call[0].user).toBe(userId)
      }
    })

    it('allows turning on its own webhook, and turning off or editing any', async () => {
      expect(
        await refusal(
          reconnectedKey,
          { isActive: false, createdByApiKey: appKey._id },
          { isActive: true },
        ),
      ).toBeNull()
      expect(
        await refusal(appKey, { isActive: true }, { isActive: false }),
      ).toBeNull()
      expect(
        await refusal(appKey, { isActive: true }, { isActive: true }),
      ).toBeNull()
      expect(
        await refusal(
          appKey,
          { isActive: false },
          { events: ['MESSAGE_RECEIVED'], deviceIds: [], name: 'n' },
        ),
      ).toBeNull()
    })

    it.each([
      ['a dashboard session', undefined],
      ['an API key the user made', ownKey],
    ])('leaves %s free to change any webhook', async (_name, apiKey) => {
      expect(
        await refusal(
          apiKey,
          { isActive: false },
          { ...secret, isActive: 'true' },
        ),
      ).toBeNull()
      expect(
        webhookService.update.mock.calls[0][0].beforeChange,
      ).toBeUndefined()
      expect(saves).toEqual([undefined])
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

    it('compares the address with the one the update writes over', async () => {
      stored = doc({ deliveryUrl: 'https://moved.example.com/in' })
      await controller.updateWebhook(req(appKey), 'w1', {
        deliveryUrl: 'https://example.com/hook?token=abc',
      } as any)
      await flush()
      expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
      expect(mailService.sendTemplated.mock.calls[0][0].key).toBe(
        WEBHOOK_ADDRESS_CHANGED_EMAIL,
      )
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
      // Only a connected app's update is checked against the stored webhook
      expect(
        webhookService.update.mock.calls[0][0].beforeChange,
      ).toBeUndefined()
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
      expect(appConnectionModel.findOne.mock.calls.at(-1)[0]).toEqual({
        _id: claudeConnection,
      })
    })

    it('finds the connection by key when the key does not name it', async () => {
      const { appConnection, ...keyWithoutConnection } = appKey
      await controller.createWebhook(req(keyWithoutConnection), {} as any)
      await flush()
      expect(appConnection).toBe(claudeConnection)
      expect(appConnectionModel.findOne.mock.calls.at(-1)[0]).toEqual({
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
