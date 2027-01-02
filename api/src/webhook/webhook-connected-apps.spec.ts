import { HttpException, Logger } from '@nestjs/common'
import axios from 'axios'
import { createHash } from 'crypto'
import { Types } from 'mongoose'
import { InMemoryModel, Row } from '../../test/in-memory-model'
import { ZAPIER_CLIENT_KEY } from '../app-connections/zapier-app'
import {
  DELETE_REFUSED,
  WEBHOOK_ADDED_EMAIL,
  WebhookAppConnectionService,
} from './webhook-app-connection.service'
import { WebhookController } from './webhook.controller'
import { WebhookService } from './webhook.service'
import { ZapierWebhooksService } from './zapier-webhooks.service'

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

// The webhook rules of connected apps through the real controller and
// services, on in-memory collections. Only the queue and the mail are mocks.

const ZAP_URL = 'https://hooks.zapier.com/hooks/standard/1/abc/'
const NEW_ZAP_URL = 'https://hooks.zapier.com/hooks/standard/2/def/'
const OWN_SERVER = 'https://example.com/hook'
const SECRET = 'a-signing-secret-of-enough-length'

// Mongoose documents can save themselves; the update route relies on it
class SavingModel extends InMemoryModel {
  findOne(filter: Row): any {
    return super.findOne(filter).then((copy: Row | null) => {
      if (!copy) return null
      const save = async () => {
        Object.assign(
          this.rows.find((row) => String(row._id) === String(copy._id)),
          copy,
        )
      }
      return Object.defineProperty(copy, 'save', {
        value: save,
        enumerable: false,
      })
    })
  }
}

describe('webhooks of connected apps', () => {
  const userId = new Types.ObjectId()
  const otherUserId = new Types.ObjectId()
  let webhooks: SavingModel
  let apiKeys: InMemoryModel
  let connections: InMemoryModel
  let queue: { addZapierHookEndedJob: jest.Mock }
  let sendTemplated: jest.Mock
  let controller: WebhookController
  let webhookService: WebhookService
  let notification: Row
  let zapierWebhooks: ZapierWebhooksService

  beforeEach(() => {
    webhooks = new SavingModel()
    apiKeys = new InMemoryModel()
    connections = new InMemoryModel()
    queue = { addZapierHookEndedJob: jest.fn().mockResolvedValue(undefined) }
    sendTemplated = jest.fn().mockResolvedValue('sent')
    webhookService = new WebhookService(
      webhooks as any,
      { findOneAndUpdate: async () => notification } as any,
      queue as any,
      {} as any, // mailService
      {} as any, // usersService
      { getUserLimits: async () => ({ webhookLimit: -1 }) } as any,
      {} as any, // deviceModel
    )
    controller = new WebhookController(
      webhookService,
      new WebhookAppConnectionService(
        apiKeys as any,
        connections as any,
        { sendTemplated } as any,
        webhooks as any,
      ),
    )
    zapierWebhooks = new ZapierWebhooksService(
      webhooks as any,
      apiKeys as any,
      connections as any,
      webhookService,
    )
  })

  const connect = (clientKey: string, user = userId): Row => {
    const connection = connections.seed({
      user,
      clientKey,
      appName: 'App',
      nameConfirmed: true,
      kind: 'known',
    })
    const key = apiKeys.seed({
      user,
      source: 'app-connection',
      name: 'App',
      appConnection: connection._id,
    })
    connection.apiKey = key._id
    return key
  }
  const ownKey = (): Row => apiKeys.seed({ user: userId, name: 'my server' })
  const request = (apiKey?: Row, user = userId) => ({
    user: { _id: user },
    ...(apiKey && { apiKey }),
  })
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const add = async (apiKey?: Row, deliveryUrl = ZAP_URL) => {
    const { data } = await controller.createWebhook(request(apiKey), {
      deliveryUrl,
      signingSecret: SECRET,
      events: ['MESSAGE_RECEIVED'],
    } as any)
    await flush()
    const row = webhooks.rows.find(
      (entry) => String(entry._id) === String(data._id),
    )
    // The schema defaults, which the in-memory collection does not have
    row.isActive = true
    row.deletedAt = null
    return row
  }
  const remove = (webhook: Row, apiKey?: Row, user = userId) =>
    controller.deleteWebhook(request(apiKey, user), String(webhook._id))
  const setAddress = (webhook: Row, deliveryUrl: string, apiKey?: Row) =>
    controller.updateWebhook(request(apiKey), String(webhook._id), {
      deliveryUrl,
    } as any)
  const refusal = async (call: Promise<unknown>) => {
    const error = await call.then(
      () => null,
      (reason) => reason as HttpException,
    )
    return error && { status: error.getStatus(), body: error.getResponse() }
  }

  it('knows Zapier by the hash of its client id', () => {
    const hash = createHash('sha256').update('textbee-zapier').digest('hex')
    expect(ZAPIER_CLIENT_KEY).toBe(hash.slice(0, 24))
  })

  describe('the stored clientKey', () => {
    it('is stored only when a connected app adds the webhook', async () => {
      const added = await Promise.all([
        add(connect('ck-a')),
        add(ownKey()),
        add(),
      ])
      expect(added.map((row) => row.createdByClientKey)).toEqual([
        'ck-a',
        undefined,
        undefined,
      ])
    })

    it('is not stored when it is blank or the connection is gone', async () => {
      const lost = connect('ck-a')
      connections.rows = []
      for (const key of [connect(''), lost]) {
        expect(await add(key)).not.toHaveProperty('createdByClientKey')
      }
    })

    it('is never returned', async () => {
      const key = connect('ck-a')
      const { data: created } = await controller.createWebhook(request(key), {
        deliveryUrl: OWN_SERVER,
        signingSecret: SECRET,
        events: ['MESSAGE_RECEIVED'],
      } as any)
      webhooks.rows[0].deletedAt = null
      for (const apiKey of [key, undefined]) {
        const { data } = await controller.getWebhooks(request(apiKey))
        for (const item of [created, ...data]) {
          expect(item).not.toHaveProperty('createdByClientKey')
        }
      }
    })
  })

  describe('delete by a connected app', () => {
    it('works on a webhook the app added', async () => {
      const key = connect('ck-a')
      const webhook = await add(key, OWN_SERVER)
      await expect(remove(webhook, key)).resolves.toEqual({
        data: { success: true },
      })
      expect(webhook.deletedAt).toBeInstanceOf(Date)
      expect(webhook.isActive).toBe(false)
    })

    it('works after a reconnect, also when the old key was deleted', async () => {
      const old = connect('ck-a')
      const webhook = await add(old)
      apiKeys.rows = []
      connections.rows = []
      await expect(remove(webhook, connect('ck-a'))).resolves.toBeDefined()
    })

    it('works on a webhook without a stored clientKey while its creator key exists', async () => {
      const old = connect('ck-a')
      const [kept, lost] = [await add(old), await add(old)]
      delete kept.createdByClientKey
      delete lost.createdByClientKey
      const current = connect('ck-a')
      await expect(remove(kept, current)).resolves.toBeDefined()

      await apiKeys.deleteOne({ _id: old._id })
      expect(await refusal(remove(lost, current))).toMatchObject({
        status: 403,
      })
    })

    it('is refused on a webhook the app did not add', async () => {
      const caller = connect('ck-a')
      for (const webhook of [
        await add(connect('ck-b')),
        await add(connect('')),
        await add(ownKey()),
        await add(),
      ]) {
        expect(await refusal(remove(webhook, caller))).toEqual({
          status: 403,
          body: { error: DELETE_REFUSED, code: 'KEY_SCOPE' },
        })
        expect(webhook.deletedAt).toBeNull()
        expect(webhook.isActive).toBe(true)
      }
      expect(DELETE_REFUSED).toBe(
        'Connected apps can delete only webhooks they added.',
      )
    })

    it('answers 404 for another account and for a webhook that is already deleted', async () => {
      const key = connect('ck-a')
      const webhook = await add(key)
      const foreign = connect('ck-a', otherUserId)
      expect(
        await refusal(remove(webhook, foreign, otherUserId)),
      ).toMatchObject({ status: 404 })
      expect(webhook.deletedAt).toBeNull()

      await remove(webhook, key)
      expect(await refusal(remove(webhook, key))).toMatchObject({ status: 404 })
    })

    it('leaves the dashboard and own API keys free to delete any webhook', async () => {
      for (const apiKey of [undefined, ownKey()]) {
        const webhook = await add(connect('ck-a'), OWN_SERVER)
        await expect(remove(webhook, apiKey)).resolves.toEqual({
          data: { success: true },
        })
        expect(webhook.deletedAt).toBeInstanceOf(Date)
      }
    })
  })

  describe('who set the address', () => {
    it('is stored when anyone but the app that added the webhook changes it', async () => {
      const key = connect('ck-a')
      for (const other of [undefined, ownKey(), connect('ck-b')]) {
        const webhook = await add(key)
        await setAddress(webhook, OWN_SERVER, other)
        expect(webhook.appDeliveryUrl).toBe(ZAP_URL)
        await setAddress(webhook, 'https://example.com/other', other)
        expect(webhook.appDeliveryUrl).toBe(ZAP_URL)
        // The app sets it again, after a reconnect
        await setAddress(webhook, NEW_ZAP_URL, connect('ck-a'))
        expect(webhook.appDeliveryUrl).toBeUndefined()
      }
    })

    it('stays when the app sends the address that the user set', async () => {
      const key = connect('ck-a')
      const webhook = await add(key)
      await setAddress(webhook, OWN_SERVER)
      await controller.updateWebhook(request(key), String(webhook._id), {
        name: 'Orders',
        deliveryUrl: OWN_SERVER,
      } as any)
      expect(webhook.name).toBe('Orders')
      expect(webhook.appDeliveryUrl).toBe(ZAP_URL)
    })

    it('is not stored when the address does not change', async () => {
      const webhook = await add(connect('ck-a'))
      await setAddress(webhook, webhook.deliveryUrl)
      expect(webhook.appDeliveryUrl).toBeUndefined()
    })

    it('is not stored on a webhook that no app added', async () => {
      const webhook = await add()
      await setAddress(webhook, OWN_SERVER)
      expect(webhook.appDeliveryUrl).toBeUndefined()
    })

    it('is never returned, and decides isZapier and zapierAddressChanged', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const webhook = await add(key)
      const other = await add(connect('ck-b'))
      const list = async () => (await controller.getWebhooks(request())).data
      const find = async (row: Row) =>
        (await list()).find((item) => String(item._id) === String(row._id))
      expect(await find(webhook)).toMatchObject({ isZapier: true })
      expect(await find(webhook)).not.toHaveProperty('zapierAddressChanged')

      const { data } = await setAddress(
        webhook,
        'https://hooks.zapier.com/hooks/catch/1/own/',
      )
      await setAddress(other, OWN_SERVER)
      const changed = await find(webhook)
      expect(changed).toMatchObject({ zapierAddressChanged: true })
      expect(changed).not.toHaveProperty('isZapier')
      for (const item of [data, changed, await find(other)]) {
        expect(item).not.toHaveProperty('appDeliveryUrl')
      }
      expect(await find(other)).not.toHaveProperty('isZapier')
      expect(await find(other)).not.toHaveProperty('zapierAddressChanged')

      await setAddress(webhook, ZAP_URL)
      const back = await find(webhook)
      expect(back).toMatchObject({ isZapier: true })
      expect(back).not.toHaveProperty('zapierAddressChanged')
      expect(back).not.toHaveProperty('appDeliveryUrl')
    })
  })

  describe('a 410 from the address', () => {
    const answer410 = async (webhook: Row) => {
      jest.spyOn(console, 'log').mockImplementationOnce(() => undefined)
      mockedAxios.post.mockRejectedValueOnce({
        response: { status: 410, data: '' },
      })
      notification = {
        _id: 'n1',
        webhookSubscription: webhook._id,
        payload: {},
        deliveryAttemptCount: 0,
        save: async () => undefined,
      }
      await webhookService.attemptWebhookDelivery('n1')
      return !!webhook.deletedAt
    }

    it('deletes the webhook when the address never changed', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const webhook = await add(key)
      await expect(answer410(webhook)).resolves.toBe(true)

      // The dashboard sends the same address with every other edit
      const renamed = await add(key)
      await controller.updateWebhook(request(), String(renamed._id), {
        name: 'Orders',
        deliveryUrl: renamed.deliveryUrl,
      } as any)
      await expect(answer410(renamed)).resolves.toBe(true)
    })

    it('keeps the webhook after the user changed the address, until the app sets it', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const webhook = await add(key)
      await setAddress(webhook, OWN_SERVER)
      await expect(answer410(webhook)).resolves.toBe(false)
      expect(webhook.isActive).toBe(true)

      await setAddress(webhook, ZAP_URL, key)
      await expect(answer410(webhook)).resolves.toBe(true)
    })

    it('deletes the webhook after the user put the first address back', async () => {
      const webhook = await add(connect(ZAPIER_CLIENT_KEY))
      await setAddress(webhook, OWN_SERVER)
      await setAddress(webhook, ZAP_URL)
      await expect(answer410(webhook)).resolves.toBe(true)
    })

    it('does not change what Zapier can delete itself', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const same = await add(key)
      const moved = await add(key)
      await setAddress(moved, OWN_SERVER)
      for (const webhook of [same, moved]) {
        await expect(remove(webhook, key)).resolves.toBeDefined()
        expect(webhook.deletedAt).toBeInstanceOf(Date)
      }
    })
  })

  describe('the webhook added email', () => {
    const emails = () =>
      sendTemplated.mock.calls.filter(
        ([mail]) => mail.key === WEBHOOK_ADDED_EMAIL,
      ).length

    it('goes out for the first webhook of an app on a host only', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      await add(key)
      expect(emails()).toBe(1)
      await add(key, 'https://hooks.zapier.com/hooks/standard/2/def/')
      await add(connect(ZAPIER_CLIENT_KEY))
      expect(emails()).toBe(1)
    })

    it('counts deleted webhooks', async () => {
      const key = connect('ck-a')
      await remove(await add(key), key)
      await add(key)
      expect(emails()).toBe(1)
    })

    it('counts a webhook without a stored clientKey', async () => {
      const key = connect('ck-a')
      delete (await add(key)).createdByClientKey
      await add(connect('ck-a'))
      expect(emails()).toBe(1)
    })

    it('goes out again for another host, another app and another account', async () => {
      await add(connect('ck-a'))
      await add(connect('ck-a'), OWN_SERVER)
      await add(connect('ck-a'), 'https://example.com:8443/hook')
      await add(connect('ck-b'))
      expect(emails()).toBe(4)
      const foreign = connect('ck-a', otherUserId)
      await controller.createWebhook(request(foreign, otherUserId), {
        deliveryUrl: ZAP_URL,
        signingSecret: SECRET,
        events: ['MESSAGE_RECEIVED'],
      } as any)
      await flush()
      expect(emails()).toBe(5)
    })

    it('does not count webhooks the user made on the same host', async () => {
      await add()
      await add(ownKey())
      expect(emails()).toBe(0)
      await add(connect('ck-a'))
      expect(emails()).toBe(1)
    })

    it('goes out when the lookup fails', async () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined)
      const key = connect('ck-a')
      await add(key)
      jest.spyOn(webhooks, 'find').mockImplementation(() => {
        throw new Error('database down')
      })
      await add(key)
      expect(emails()).toBe(2)
      error.mockRestore()
    })
  })

  describe('telling Zapier that a webhook ended', () => {
    const ended = () => queue.addZapierHookEndedJob.mock.calls
    const turnOff = (webhook: Row, apiKey?: Row, fields: Row = {}) =>
      controller.updateWebhook(request(apiKey), String(webhook._id), {
        isActive: false,
        ...fields,
      } as any)

    it('happens once when the user deletes or turns off a webhook of its app', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const deleted = await add(key)
      await remove(deleted)
      expect(ended()).toEqual([[String(deleted._id), ZAP_URL]])

      const paused = await add(key)
      await turnOff(paused)
      await turnOff(paused)
      await remove(paused)
      expect(ended()).toEqual([
        [String(deleted._id), ZAP_URL],
        [String(paused._id), ZAP_URL],
      ])
    })

    it('uses the address that received the events when the same update moves it', async () => {
      const webhook = await add(connect(ZAPIER_CLIENT_KEY))
      await turnOff(webhook, undefined, { deliveryUrl: OWN_SERVER })
      expect(webhook.deliveryUrl).toBe(OWN_SERVER)
      expect(ended()).toEqual([[String(webhook._id), ZAP_URL]])
    })

    it('happens when another connected app turns the webhook off', async () => {
      const webhook = await add(connect(ZAPIER_CLIENT_KEY))
      await turnOff(webhook, connect('ck-b'))
      expect(ended()).toHaveLength(1)
    })

    it('does not happen when Zapier ends it itself, with any of its keys', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      await remove(await add(key), key)
      await remove(await add(key), connect(ZAPIER_CLIENT_KEY))
      await turnOff(await add(key), key)
      expect(ended()).toEqual([])
    })

    it('does not happen for other webhooks, apps and hosts, or other edits', async () => {
      const zapier = connect(ZAPIER_CLIENT_KEY)
      await remove(await add())
      await remove(await add(ownKey()))
      await remove(await add(connect('ck-b')))
      await remove(await add(zapier, OWN_SERVER))
      await remove(await add(zapier, 'https://hooks.zapier.com.example.com/a'))
      const kept = await add(zapier)
      await controller.updateWebhook(request(), String(kept._id), {
        name: 'New name',
        isActive: true,
      } as any)
      expect(ended()).toEqual([])
    })

    it('never fails or holds up the request', async () => {
      const error = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined)
      const key = connect(ZAPIER_CLIENT_KEY)
      queue.addZapierHookEndedJob.mockRejectedValueOnce(new Error('redis down'))
      await expect(remove(await add(key))).resolves.toBeDefined()
      queue.addZapierHookEndedJob.mockReturnValueOnce(
        new Promise(() => undefined),
      )
      await expect(remove(await add(key))).resolves.toBeDefined()
      await flush()
      expect(error).toHaveBeenCalledTimes(1)
      error.mockRestore()
    })
  })

  describe('after the last Zapier key ends', () => {
    it('deletes the Zapier webhooks of the account and tells Zapier', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const [first, second] = [await add(key), await add(key)]
      key.revokedAt = new Date()

      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(2)
      for (const webhook of [first, second]) {
        expect(webhook.deletedAt).toBeInstanceOf(Date)
      }
      expect(queue.addZapierHookEndedJob).toHaveBeenCalledTimes(2)
    })

    it('waits for the last key when Zapier connected more than once', async () => {
      const old = connect(ZAPIER_CLIENT_KEY)
      const webhook = await add(old)
      const current = connect(ZAPIER_CLIENT_KEY)
      old.revokedAt = new Date()
      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(0)
      expect(webhook.deletedAt).toBeNull()

      current.revokedAt = new Date()
      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(1)
    })

    it('does not count live keys of other apps or accounts', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      await add(key)
      key.revokedAt = new Date()
      connect('ck-b')
      ownKey()
      connect(ZAPIER_CLIENT_KEY, otherUserId)
      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(1)
    })

    it('keeps webhooks of other apps, of the user, and on other hosts', async () => {
      const zapier = connect(ZAPIER_CLIENT_KEY)
      const other = connect('ck-b')
      const kept = [
        await add(zapier, OWN_SERVER),
        await add(other),
        await add(other, OWN_SERVER),
        await add(),
      ]
      for (const key of [zapier, other]) key.revokedAt = new Date()
      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(0)
      for (const webhook of kept) expect(webhook.deletedAt).toBeNull()
      expect(queue.addZapierHookEndedJob).not.toHaveBeenCalled()
    })

    it('keeps a webhook whose address the user changed to another Zapier hook', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const webhook = await add(key)
      await setAddress(webhook, 'https://hooks.zapier.com/hooks/catch/1/own/')
      key.revokedAt = new Date()
      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(0)
      expect(webhook.deletedAt).toBeNull()
      expect(queue.addZapierHookEndedJob).not.toHaveBeenCalled()
    })

    it('keeps a webhook whose address changes after it was read', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined)
      const key = connect(ZAPIER_CLIENT_KEY)
      const [moved, same] = [await add(key), await add(key)]
      key.revokedAt = new Date()
      const exists = apiKeys.exists.bind(apiKeys)
      jest.spyOn(apiKeys, 'exists').mockImplementationOnce(async (filter) => {
        await setAddress(moved, OWN_SERVER)
        return exists(filter)
      })

      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(1)
      expect(moved).toMatchObject({ deletedAt: null, isActive: true })
      expect(same.deletedAt).toBeInstanceOf(Date)
      expect(queue.addZapierHookEndedJob.mock.calls).toEqual([
        [String(same._id), ZAP_URL],
      ])
      warn.mockRestore()
    })

    it('deletes a webhook whose first address the user put back', async () => {
      const key = connect(ZAPIER_CLIENT_KEY)
      const webhook = await add(key)
      await setAddress(webhook, OWN_SERVER)
      await setAddress(webhook, ZAP_URL)
      key.revokedAt = new Date()
      await expect(zapierWebhooks.removeIfDisconnected(userId)).resolves.toBe(1)
      expect(queue.addZapierHookEndedJob).toHaveBeenCalledTimes(1)
    })

    it('goes on with the other accounts when one fails, and logs no account data', async () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined)
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
      const added: Row[] = []
      for (const user of [userId, otherUserId]) {
        added.push(
          webhooks.seed({
            user,
            createdByClientKey: ZAPIER_CLIENT_KEY,
            deliveryUrl: ZAP_URL,
            isActive: true,
            deletedAt: null,
          }),
        )
      }
      jest.spyOn(connections, 'find').mockImplementationOnce(() => {
        throw new Error(`no answer for ${userId}`)
      })

      await zapierWebhooks.removeDisconnected()

      expect(added[0].deletedAt).toBeNull()
      expect(added[1].deletedAt).toBeInstanceOf(Date)
      expect(error).toHaveBeenCalledTimes(1)
      expect(String(error.mock.calls[0][0])).not.toContain(String(userId))
      jest.restoreAllMocks()
    })

    it('is repeated each night for accounts where it did not finish', async () => {
      const log = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined)
      const ended = connect(ZAPIER_CLIENT_KEY)
      const endedHook = await add(ended)
      ended.revokedAt = new Date()
      const live = connect(ZAPIER_CLIENT_KEY, otherUserId)
      const liveHook = webhooks.seed({
        user: otherUserId,
        createdByClientKey: ZAPIER_CLIENT_KEY,
        createdByApiKey: live._id,
        deliveryUrl: ZAP_URL,
        isActive: true,
        deletedAt: null,
      })
      await zapierWebhooks.removeDisconnected()
      expect(endedHook.deletedAt).toBeInstanceOf(Date)
      expect(liveHook.deletedAt).toBeNull()
      log.mockRestore()
    })

    it('never throws from the nightly run', async () => {
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined)
      jest
        .spyOn(webhooks, 'distinct')
        .mockRejectedValue(new Error('database down'))
      await expect(zapierWebhooks.removeDisconnected()).resolves.toBeUndefined()
      error.mockRestore()
    })
  })
})
