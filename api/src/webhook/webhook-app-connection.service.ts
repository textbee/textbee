import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import {
  ApiKey,
  ApiKeyDocument,
  APP_CONNECTION_KEY_SOURCE,
} from '../auth/schemas/api-key.schema'
import { MailService } from '../mail/mail.service'
import { appPublicUrl } from '../mail/email-links'
import { redactDeliveryUrl } from './webhook.service'

// Version 2 adds the timestamped X-Textbee-Signature header to deliveries.
export const WEBHOOK_SIGNATURE_VERSION = 2

export const WEBHOOK_ADDED_EMAIL = 'T6'
export const WEBHOOK_ADDRESS_CHANGED_EMAIL = 'T7'

type RequestKey =
  { _id?: unknown; source?: string; name?: string } | null | undefined

/** Whether the request came with the key of an app the user connected. */
export const isAppConnectionKey = (apiKey: RequestKey): boolean =>
  apiKey?.source === APP_CONNECTION_KEY_SOURCE

const plain = (subscription: any): Record<string, any> =>
  typeof subscription?.toJSON === 'function'
    ? subscription.toJSON()
    : { ...subscription }

/**
 * Webhook rules that apply only to keys of connected apps: the signing
 * secret is never returned to them, the owner gets an email when one adds a
 * webhook or changes its address, and webhooks they made name the app.
 * Dashboard sessions and every other key see no change.
 */
@Injectable()
export class WebhookAppConnectionService {
  private readonly logger = new Logger(WebhookAppConnectionService.name)

  constructor(
    @InjectModel(ApiKey.name) private apiKeyModel: Model<ApiKeyDocument>,
    private readonly mailService: MailService,
  ) {}

  /** The subscriptions as the API returns them to this caller. */
  async present(
    subscriptions: any[],
    apiKey: RequestKey,
  ): Promise<Record<string, any>[]> {
    const items = subscriptions.map(plain)
    const apps = await this.appNames(items.map((item) => item.createdByApiKey))
    const hideSecret = isAppConnectionKey(apiKey)
    return items.map(({ createdByApiKey, signingSecret, ...item }) => {
      const app = createdByApiKey
        ? apps.get(String(createdByApiKey))
        : undefined
      return {
        ...item,
        ...(!hideSecret && signingSecret !== undefined && { signingSecret }),
        ...(app !== undefined && { createdBy: { kind: 'app', name: app } }),
        signatureVersion: WEBHOOK_SIGNATURE_VERSION,
      }
    })
  }

  async presentOne(
    subscription: any,
    apiKey: RequestKey,
  ): Promise<Record<string, any>> {
    const [item] = await this.present([subscription], apiKey)
    return item
  }

  /** Tells the owner that a connected app added a webhook. Never throws. */
  async notifyAdded(userId: unknown, apiKey: RequestKey, subscription: any) {
    if (!isAppConnectionKey(apiKey)) return
    await this.send(WEBHOOK_ADDED_EMAIL, userId, apiKey, subscription)
  }

  /** Tells the owner that a connected app changed a webhook address. Never throws. */
  async notifyAddressChanged(
    userId: unknown,
    apiKey: RequestKey,
    subscription: any,
  ) {
    if (!isAppConnectionKey(apiKey)) return
    await this.send(WEBHOOK_ADDRESS_CHANGED_EMAIL, userId, apiKey, subscription)
  }

  private async send(
    key: string,
    userId: unknown,
    apiKey: RequestKey,
    subscription: any,
  ) {
    try {
      const item = plain(subscription)
      await this.mailService.sendTemplated({
        key,
        userId: new Types.ObjectId(String(userId)),
        vars: {
          appName: apiKey?.name || 'A connected app',
          // Origin and path only: a token in the query must not land in an inbox
          deliveryUrl: redactDeliveryUrl(item.deliveryUrl),
          events: (item.events ?? []).join(', '),
          webhooksUrl: `${appPublicUrl()}/dashboard/webhooks`,
        },
        meta: {
          webhookSubscriptionId: String(item._id),
          apiKeyId: String(apiKey?._id),
        },
      })
    } catch (error) {
      this.logger.error(
        `webhook ${key} email failed: ${error?.message ?? error}`,
      )
    }
  }

  // Names of the connected apps among these creator keys, by key id
  private async appNames(keyIds: unknown[]): Promise<Map<string, string>> {
    const ids = [...new Set(keyIds.filter((id) => id != null).map(String))]
    if (ids.length === 0) return new Map()
    const keys = await this.apiKeyModel
      .find(
        {
          _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
          source: APP_CONNECTION_KEY_SOURCE,
        },
        '_id name',
      )
      .lean()
    return new Map(
      keys.map((key: any) => [String(key._id), key.name ?? 'Connected app']),
    )
  }
}
