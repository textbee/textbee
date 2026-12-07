import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common'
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
import {
  AppConnection,
  AppConnectionDocument,
} from '../app-connections/schemas/app-connection.schema'
import { emailKeyName } from '../app-connections/app-connection-input'

// Version 2 adds the timestamped X-Textbee-Signature header to deliveries.
export const WEBHOOK_SIGNATURE_VERSION = 2

export const WEBHOOK_ADDED_EMAIL = 'T6'
export const WEBHOOK_ADDRESS_CHANGED_EMAIL = 'T7'

type RequestKey =
  | {
      _id?: unknown
      source?: string
      name?: string
      appConnection?: unknown
    }
  | null
  | undefined

const NAME_FOR_EMAIL_FALLBACK = 'A connected app'

export const SECRET_CHANGE_REFUSED =
  'Connected apps can change the signing secret only on webhooks they added.'
export const TURN_ON_REFUSED =
  'Connected apps can turn on only webhooks they added.'

type CreatorKey = { name: string; appConnection?: unknown }

const keyScope = (error: string) =>
  new HttpException({ error, code: 'KEY_SCOPE' }, HttpStatus.FORBIDDEN)

// Whether the caller's app added a webhook, given the key that created it
type OwnsWebhook = (createdByApiKey: unknown) => boolean

// Scheme, host and port only
function originOf(deliveryUrl: unknown): string {
  try {
    return new URL(String(deliveryUrl)).origin
  } catch {
    return ''
  }
}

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
    @InjectModel(AppConnection.name)
    private appConnectionModel: Model<AppConnectionDocument>,
    private readonly mailService: MailService,
  ) {}

  /**
   * The subscriptions as the API returns them to this caller. A connected
   * app gets no signing secret, and only the origin of the address of a
   * webhook another app or the user added.
   */
  async present(
    subscriptions: any[],
    apiKey: RequestKey,
    userId: unknown,
  ): Promise<Record<string, any>[]> {
    const items = subscriptions.map(plain)
    const creators = await this.creatorKeys(
      userId,
      items.map((item) => item.createdByApiKey),
    )
    const appCaller = isAppConnectionKey(apiKey)
    const owns = appCaller
      ? await this.ownership(apiKey, userId, creators)
      : () => false
    return items.map(({ createdByApiKey, signingSecret, ...item }) => {
      const creator = createdByApiKey
        ? creators.get(String(createdByApiKey))
        : undefined
      const hideUrl = appCaller && !owns(createdByApiKey)
      return {
        ...item,
        ...(hideUrl && {
          deliveryUrl: originOf(item.deliveryUrl),
          deliveryUrlHidden: true,
        }),
        ...(!appCaller && signingSecret !== undefined && { signingSecret }),
        ...(creator && { createdBy: { kind: 'app', name: creator.name } }),
        signatureVersion: WEBHOOK_SIGNATURE_VERSION,
      }
    })
  }

  async presentOne(
    subscription: any,
    apiKey: RequestKey,
    userId: unknown,
  ): Promise<Record<string, any>> {
    const [item] = await this.present([subscription], apiKey, userId)
    return item
  }

  /**
   * Refuses the changes a connected app may make only on webhooks it added:
   * a new signing secret, and turning a webhook on. Other callers pass.
   * Returns the fields that must still hold when the update is saved.
   */
  async assertMayUpdate(
    apiKey: RequestKey,
    userId: unknown,
    subscription: any,
    update: Record<string, any>,
  ): Promise<Record<string, unknown> | undefined> {
    if (!isAppConnectionKey(apiKey)) return undefined
    const item = plain(subscription)
    const creators = await this.creatorKeys(userId, [item.createdByApiKey])
    const owns = await this.ownership(apiKey, userId, creators)
    if (owns(item.createdByApiKey)) return undefined
    const has = (field: string) =>
      Object.prototype.hasOwnProperty.call(update ?? {}, field)
    if (has('signingSecret')) throw keyScope(SECRET_CHANGE_REFUSED)
    // Any value but false may turn the webhook on once Mongoose casts it, so
    // only a webhook that is on now, and still on at the save, may take one
    if (has('isActive') && update.isActive !== false) {
      if (item.isActive !== true) throw keyScope(TURN_ON_REFUSED)
      return { isActive: true }
    }
    return undefined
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
          appName: await this.emailAppName(apiKey),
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

  // The app name as the app connected email (T5) shows it: a name textbee
  // does not know gets spaces in place of dots and slashes
  private async emailAppName(apiKey: RequestKey): Promise<string> {
    const connection = await this.appConnectionModel
      .findOne(
        apiKey?.appConnection
          ? { _id: apiKey.appConnection }
          : { apiKey: apiKey?._id },
        'appName nameConfirmed claimedName kind',
      )
      .lean()
    if (connection) return emailKeyName(connection) || NAME_FOR_EMAIL_FALLBACK
    return (
      (apiKey?.name ?? '')
        .replace(/[./\\]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim() || NAME_FOR_EMAIL_FALLBACK
    )
  }

  /**
   * Which creator keys belong to the caller's app. The same app is the
   * caller's own key, a key of the same app connection, or a key of another
   * connection of this account with the same non-empty clientKey: each
   * connect makes a new connection, and clientKey (the hash of the app's
   * client id) is what stays the same across reconnects.
   */
  private async ownership(
    apiKey: RequestKey,
    userId: unknown,
    creators: Map<string, CreatorKey>,
  ): Promise<OwnsWebhook> {
    const callerConnection =
      apiKey?.appConnection != null ? String(apiKey.appConnection) : undefined
    const connectionIds = new Set(
      [...creators.values()]
        .map((creator) => creator.appConnection)
        .filter((id) => id != null)
        .map(String),
    )
    if (callerConnection) connectionIds.add(callerConnection)
    // Without a connection id on the key, find its connection by key id,
    // and never by a missing one
    const byKey = !callerConnection && apiKey?._id != null

    const clientKeys = new Map<string, string>()
    let callerClientKey: string | undefined
    if (connectionIds.size > 0 || byKey) {
      const connections = await this.appConnectionModel
        .find(
          {
            user: userId,
            $or: [
              {
                _id: {
                  $in: [...connectionIds].map((id) => new Types.ObjectId(id)),
                },
              },
              ...(byKey ? [{ apiKey: apiKey._id }] : []),
            ],
          },
          '_id clientKey apiKey',
        )
        .lean()
      for (const connection of connections as any[]) {
        if (connection.clientKey) {
          clientKeys.set(String(connection._id), connection.clientKey)
        }
        const isCaller = callerConnection
          ? String(connection._id) === callerConnection
          : byKey && String(connection.apiKey) === String(apiKey._id)
        if (isCaller && connection.clientKey) {
          callerClientKey = connection.clientKey
        }
      }
    }

    return (createdByApiKey) => {
      if (!createdByApiKey) return false
      if (
        apiKey?._id != null &&
        String(apiKey._id) === String(createdByApiKey)
      ) {
        return true
      }
      const creator = creators.get(String(createdByApiKey))
      if (creator?.appConnection == null) return false
      const creatorConnection = String(creator.appConnection)
      if (callerConnection && creatorConnection === callerConnection) {
        return true
      }
      return (
        callerClientKey !== undefined &&
        clientKeys.get(creatorConnection) === callerClientKey
      )
    }
  }

  // The connected app keys among these creator keys, by key id
  private async creatorKeys(
    userId: unknown,
    keyIds: unknown[],
  ): Promise<Map<string, CreatorKey>> {
    const ids = [...new Set(keyIds.filter((id) => id != null).map(String))]
    if (ids.length === 0) return new Map()
    const keys = await this.apiKeyModel
      .find(
        {
          _id: { $in: ids.map((id) => new Types.ObjectId(id)) },
          user: userId,
          source: APP_CONNECTION_KEY_SOURCE,
        },
        '_id name appConnection',
      )
      .lean()
    return new Map(
      keys.map((key: any) => [
        String(key._id),
        { name: key.name ?? 'Connected app', appConnection: key.appConnection },
      ]),
    )
  }
}
