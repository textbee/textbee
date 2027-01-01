import { Types } from 'mongoose'
import { GatewayController } from './gateway.controller'
import { GatewayService } from './gateway.service'
import { InMemoryModel } from '../../test/in-memory-model'
import { RatingRequestService } from './rating-request'
import { MessageTemplatesService } from './templates/message-templates.service'

const noTemplates = {} as MessageTemplatesService
const noRatings = {} as RatingRequestService

describe('GatewayController API key recording', () => {
  const deviceId = '507f1f77bcf86cd799439011'
  const apiKeyId = new Types.ObjectId()
  const user = { _id: new Types.ObjectId() }
  // What AuthGuard leaves on the request for each kind of sign-in
  const apiKeyRequest = { user, apiKey: { _id: apiKeyId, user: user._id } }
  const sessionRequest = { user }

  let gatewayService: {
    heartbeat: jest.Mock
    registerDevice: jest.Mock
    updateDevice: jest.Mock
    completeSignInConnect: jest.Mock
  }
  let controller: GatewayController

  beforeEach(() => {
    gatewayService = {
      heartbeat: jest.fn().mockResolvedValue({ success: true }),
      registerDevice: jest.fn().mockResolvedValue({ _id: deviceId }),
      updateDevice: jest.fn().mockResolvedValue({ _id: deviceId }),
      completeSignInConnect: jest.fn().mockResolvedValue(undefined),
    }
    controller = new GatewayController(
      gatewayService as unknown as GatewayService,
      noTemplates,
      noRatings,
    )
  })

  it('passes the key id of a heartbeat to the service', async () => {
    await controller.heartbeat(deviceId, {} as any, apiKeyRequest)

    expect(gatewayService.heartbeat).toHaveBeenCalledWith(
      deviceId,
      {},
      apiKeyId,
      {},
      false,
      false,
    )
  })

  it('says when the key of a heartbeat is a phone sign-in key', async () => {
    const signInRequest = { user, apiKey: { _id: apiKeyId, user: user._id, source: 'device-link' } }
    await controller.heartbeat(deviceId, {} as any, signInRequest)

    expect(gatewayService.heartbeat).toHaveBeenCalledWith(deviceId, {}, apiKeyId, {}, true, false)
  })

  it('passes no key id for a heartbeat signed in with a dashboard session', async () => {
    await controller.heartbeat(deviceId, {} as any, sessionRequest)

    expect(gatewayService.heartbeat).toHaveBeenCalledWith(
      deviceId,
      {},
      undefined,
      {},
      false,
      false,
    )
  })

  it('passes the key id of a registration to the service', async () => {
    await controller.registerDevice({ model: 'Pixel 8' } as any, apiKeyRequest)

    expect(gatewayService.registerDevice).toHaveBeenCalledWith(
      { model: 'Pixel 8' },
      user,
      apiKeyId,
      {},
    )
  })

  it('passes no key id for a registration signed in with a dashboard session', async () => {
    await controller.registerDevice({ model: 'Pixel 8' } as any, sessionRequest)

    expect(gatewayService.registerDevice).toHaveBeenCalledWith(
      { model: 'Pixel 8' },
      user,
      undefined,
      {},
    )
  })

  it('passes a hand-made key as the request key, not as a sign-in key, and ignores a key field in the body', async () => {
    await controller.updateDevice(
      deviceId,
      { name: 'Office', apiKey: String(apiKeyId) } as any,
      apiKeyRequest,
    )

    expect(gatewayService.updateDevice).toHaveBeenCalledWith(
      deviceId,
      { name: 'Office' },
      { apiKeyId: undefined, requestKeyId: apiKeyId, phone: {}, replacedKey: false },
    )
  })

  it('records a phone sign-in key for a device update and completes its connect', async () => {
    const signInKey = {
      _id: apiKeyId,
      user: user._id,
      source: 'device-link',
      linkedDevice: deviceId,
    }
    const headers = { 'x-install-id': 'install-a', 'x-phone-id': 'p'.repeat(64), 'x-app-signer': 's'.repeat(64) }
    await controller.updateDevice(deviceId, { fcmToken: 'token-a' } as any, {
      user,
      apiKey: signInKey,
      headers,
    })

    const phone = { installId: 'install-a', phoneId: 'p'.repeat(64), phoneSigner: 's'.repeat(64) }
    expect(gatewayService.updateDevice).toHaveBeenCalledWith(
      deviceId,
      { fcmToken: 'token-a' },
      { apiKeyId, requestKeyId: apiKeyId, phone, replacedKey: false },
    )
    expect(gatewayService.completeSignInConnect).toHaveBeenCalledWith(deviceId, signInKey, phone)
  })

  it('passes the install id of a registration to the service', async () => {
    await controller.registerDevice(
      { fcmToken: 'token-a', installId: 'install-a', pushInstallId: 'x' } as any,
      apiKeyRequest,
    )

    expect(gatewayService.registerDevice).toHaveBeenCalledWith(
      { fcmToken: 'token-a', installId: 'install-a' },
      user,
      apiKeyId,
      {},
    )
  })

  it('passes the install id of a device update to the service', async () => {
    await controller.updateDevice(
      deviceId,
      { fcmToken: 'token-a', installId: 'install-a', pushInstallId: 'x' } as any,
      sessionRequest,
    )

    expect(gatewayService.updateDevice).toHaveBeenCalledWith(
      deviceId,
      { fcmToken: 'token-a', installId: 'install-a' },
      { apiKeyId: undefined, requestKeyId: undefined, phone: {}, replacedKey: false },
    )
    expect(gatewayService.completeSignInConnect).not.toHaveBeenCalled()
  })

  describe('a sign-in key revoked when another install took the device over', () => {
    const replacedKey = {
      _id: apiKeyId,
      user: user._id,
      source: 'device-link',
      linkedDevice: deviceId,
      deviceLink: new Types.ObjectId(),
      revokedAt: new Date('2026-12-01T00:00:00Z'),
      revokedFor: 'replaced-install',
    }
    // The install id of the newer install must not make it a live key
    const headers = { 'x-install-id': 'install-new' }
    const request = () => ({ user, apiKey: replacedKey, replacedSignInKey: true, headers })

    it('never completes a connect on an update, and is served as replaced', async () => {
      await controller.updateDevice(deviceId, { fcmToken: 'token-old' } as any, request())

      expect(gatewayService.updateDevice).toHaveBeenCalledWith(
        deviceId,
        { fcmToken: 'token-old' },
        {
          apiKeyId: undefined,
          requestKeyId: apiKeyId,
          phone: { installId: 'install-new' },
          replacedKey: true,
        },
      )
      expect(gatewayService.completeSignInConnect).not.toHaveBeenCalled()
    })

    it('is not a sign-in key on a heartbeat', async () => {
      await controller.heartbeat(deviceId, {} as any, request())

      expect(gatewayService.heartbeat).toHaveBeenCalledWith(
        deviceId,
        {},
        apiKeyId,
        { installId: 'install-new' },
        false,
        true,
      )
    })

    it('gets an empty message page without a read', async () => {
      const service = { getMessages: jest.fn() }
      const routes = new GatewayController(service as unknown as GatewayService, noTemplates, noRatings)

      await expect(
        routes.getMessages(deviceId, { ...request(), query: { page: '2', limit: '20' } }),
      ).resolves.toEqual({ meta: { page: 2, limit: 20, total: 0, totalPages: 0 }, data: [] })
      expect(service.getMessages).not.toHaveBeenCalled()
    })

    it('is flagged on the other app routes of its device', async () => {
      const service = {
        receiveSMS: jest.fn().mockResolvedValue({}),
        claimPendingMessages: jest.fn().mockResolvedValue([]),
        claimMessages: jest.fn().mockResolvedValue({ data: [] }),
        updateSMSStatus: jest.fn().mockResolvedValue({}),
        disconnectDevice: jest.fn().mockResolvedValue({ disconnected: true }),
      }
      const routes = new GatewayController(service as unknown as GatewayService, noTemplates, noRatings)
      const phone = { installId: 'install-new' }

      await routes.receiveSMS(deviceId, {} as any, request())
      await routes.claimPendingMessages(deviceId, request())
      await routes.claimMessages(deviceId, {} as any, request())
      await routes.updateSMSStatus(deviceId, {} as any, undefined, request())
      await routes.disconnectDevice(deviceId, request())

      expect(service.receiveSMS).toHaveBeenCalledWith(deviceId, {}, undefined, phone, false, true)
      expect(service.claimPendingMessages).toHaveBeenCalledWith(deviceId, phone, false, true)
      expect(service.claimMessages).toHaveBeenCalledWith(deviceId, {}, phone, false, true)
      expect(service.updateSMSStatus).toHaveBeenCalledWith(deviceId, {}, undefined, { revokedAt: replacedKey.revokedAt })
      expect(service.disconnectDevice).toHaveBeenCalledWith(deviceId, replacedKey, phone, true)
    })
  })
})

describe('GatewayController send request details', () => {
  const deviceId = '507f1f77bcf86cd799439011'
  const apiKeyId = new Types.ObjectId()
  const body = { message: 'Hi', recipients: ['+15555550123'] } as any

  const setup = () => {
    const gatewayService = {
      sendSMS: jest.fn().mockResolvedValue({ smsBatchId: 'b1' }),
      sendBulkSMS: jest.fn().mockResolvedValue({ smsBatchId: 'b2' }),
      resolveSenderDevice: jest.fn().mockResolvedValue({ _id: deviceId }),
    }
    const templates = new MessageTemplatesService(new InMemoryModel() as any, {} as any)
    const controller = new GatewayController(
      gatewayService as unknown as GatewayService,
      templates,
      noRatings,
    )
    return { gatewayService, controller }
  }

  it('passes the client and key of an API request to the service', async () => {
    const { gatewayService, controller } = setup()
    await controller.sendSMSDeviceless(
      { user: {}, apiKey: { _id: apiKeyId }, headers: { 'x-sdk-client': 'textbee-js/0.6.1' } },
      body,
    )

    expect(gatewayService.sendSMS).toHaveBeenCalledWith(deviceId, body, {
      source: 'sdk-js',
      client: 'textbee-js',
      clientVersion: '0.6.1',
      apiKey: apiKeyId,
    })
  })

  it('passes the details on the bulk route', async () => {
    const { gatewayService, controller } = setup()
    await controller.sendBulkSMSDeviceless(
      { user: {}, apiKey: { _id: apiKeyId }, headers: { 'user-agent': 'curl/8.4.0' } },
      body,
    )

    expect(gatewayService.sendBulkSMS).toHaveBeenCalledWith(deviceId, body, {
      source: 'api',
      client: 'curl',
      apiKey: apiKeyId,
    })
  })

  it('passes the details on the device send route', async () => {
    const { gatewayService, controller } = setup()
    await controller.sendSMS(deviceId, body, {
      user: {},
      apiKey: { _id: apiKeyId },
      headers: { 'x-sdk-client': 'textbee-n8n/1.3.0' },
    })

    expect(gatewayService.sendSMS).toHaveBeenCalledWith(deviceId, body, {
      source: 'n8n',
      client: 'textbee-n8n',
      clientVersion: '1.3.0',
      apiKey: apiKeyId,
    })
  })

  it('marks a device-route bulk send from the dashboard', async () => {
    const { gatewayService, controller } = setup()
    await controller.sendBulkSMS(deviceId, body, {
      user: {},
      headers: { authorization: 'Bearer token' },
    })

    expect(gatewayService.sendBulkSMS).toHaveBeenCalledWith(deviceId, body, {
      source: 'dashboard',
    })
  })
})

describe('GatewayController send with a saved template', () => {
  const deviceId = '507f1f77bcf86cd799439011'
  const user = { _id: new Types.ObjectId() }

  const setup = () => {
    const model = new InMemoryModel()
    const template = model.seed({
      user: user._id,
      name: 'Ready',
      body: 'Hi {{ name }}, order {{ order }} is ready',
      useCount: 1,
    })
    const gatewayService = {
      sendSMS: jest.fn().mockResolvedValue({ smsBatchId: 'b1' }),
      resolveSenderDevice: jest.fn().mockResolvedValue({ _id: deviceId }),
    }
    const controller = new GatewayController(
      gatewayService as unknown as GatewayService,
      new MessageTemplatesService(model as any, {} as any),
      noRatings,
    )
    return { model, template, gatewayService, controller }
  }
  const req = { user, headers: {} }

  it('sends the filled-in text through the plain send path and counts one use', async () => {
    const { model, template, gatewayService, controller } = setup()
    await controller.sendSMSDeviceless(req, {
      templateId: String(template._id),
      variables: { name: 'Ada' },
      recipients: ['+15555550123'],
    } as any)

    // sendSMS runs the size, billing and plan checks on this text
    expect(gatewayService.sendSMS).toHaveBeenCalledWith(
      deviceId,
      expect.objectContaining({
        message: 'Hi Ada, order  is ready',
        recipients: ['+15555550123'],
      }),
      expect.anything(),
    )
    expect(model.rows[0].useCount).toBe(2)
    expect(model.rows[0].lastUsedAt).toBeInstanceOf(Date)
  })

  it('counts no use when the send fails', async () => {
    const { model, template, gatewayService, controller } = setup()
    gatewayService.sendSMS.mockRejectedValue(new Error('limit'))
    await expect(
      controller.sendSMSDeviceless(req, {
        templateId: String(template._id),
        recipients: ['+15555550123'],
      } as any),
    ).rejects.toThrow('limit')
    expect(model.rows[0].useCount).toBe(1)
    expect(model.rows[0].lastUsedAt).toBeUndefined()
  })

  it('refuses message and templateId together before any send', async () => {
    const { template, gatewayService, controller } = setup()
    await expect(
      controller.sendSMSDeviceless(req, {
        templateId: String(template._id),
        message: 'Hi',
        recipients: ['+15555550123'],
      } as any),
    ).rejects.toMatchObject({
      response: { message: 'Send either message or templateId, not both' },
      status: 400,
    })
    expect(gatewayService.resolveSenderDevice).not.toHaveBeenCalled()
    expect(gatewayService.sendSMS).not.toHaveBeenCalled()
  })

  it('answers 404 for a template of another account', async () => {
    const { model, gatewayService, controller } = setup()
    const theirs = model.seed({
      user: new Types.ObjectId(),
      name: 'Theirs',
      body: 'Hi',
    })
    await expect(
      controller.sendSMSDeviceless(req, {
        templateId: String(theirs._id),
        recipients: ['+15555550123'],
      } as any),
    ).rejects.toMatchObject({
      response: { message: 'Template not found' },
      status: 404,
    })
    expect(gatewayService.sendSMS).not.toHaveBeenCalled()
  })

  it('passes a plain message body through unchanged', async () => {
    const { model, gatewayService, controller } = setup()
    const body = { message: 'Hi', recipients: ['+15555550123'] } as any
    await controller.sendSMSDeviceless(req, body)
    expect(gatewayService.sendSMS).toHaveBeenCalledWith(
      deviceId,
      body,
      expect.anything(),
    )
    expect(model.rows[0].useCount).toBe(1)
  })
})

describe('GatewayController rating request', () => {
  const user = { _id: new Types.ObjectId() }
  const deviceId = '507f1f77bcf86cd799439011'
  const ask = async (apiKey: Record<string, unknown>) => {
    const ratings = { mayAsk: jest.fn().mockResolvedValue(true) }
    const controller = new GatewayController(
      {} as GatewayService,
      noTemplates,
      ratings as unknown as RatingRequestService,
    )
    const reply = await controller.ratingRequest(deviceId, {
      user,
      apiKey,
      headers: { 'x-app-package': 'app.textbee', 'x-install-id': 'install-new' },
    })
    return { reply, args: ratings.mayAsk.mock.calls[0] }
  }

  it('sends the answer of the service, for the calling install', async () => {
    const { reply, args } = await ask({ source: 'device-link' })
    expect(reply).toEqual({ data: { ask: true } })
    expect(args[0]).toBe(deviceId)
    expect(args[1]).toMatchObject({ appPackage: 'app.textbee', installId: 'install-new' })
    expect(args[2]).toBe(true)
  })

  it('does not take a hand-made key for a sign-in key', async () => {
    expect((await ask({})).args[2]).toBe(false)
  })
})
