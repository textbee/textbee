import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Cron } from '@nestjs/schedule'
import { Model } from 'mongoose'
import {
  AppConnection,
  AppConnectionDocument,
} from '../app-connections/schemas/app-connection.schema'
import {
  isZapierWebhook,
  ZAPIER_CLIENT_KEY,
} from '../app-connections/zapier-app'
import {
  ApiKey,
  ApiKeyDocument,
  APP_CONNECTION_KEY_SOURCE,
} from '../auth/schemas/api-key.schema'
import {
  WebhookSubscription,
  WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { WebhookService } from './webhook.service'

/**
 * Deletes the webhooks of the Zapier app once its last key on the account
 * ended: without a key, Zapier cannot delete them itself. Webhooks of other
 * connected apps stay, because they can point at the user's own server.
 */
@Injectable()
export class ZapierWebhooksService {
  private readonly logger = new Logger(ZapierWebhooksService.name)

  constructor(
    @InjectModel(WebhookSubscription.name)
    private readonly webhookSubscriptionModel: Model<WebhookSubscriptionDocument>,
    @InjectModel(ApiKey.name)
    private readonly apiKeyModel: Model<ApiKeyDocument>,
    @InjectModel(AppConnection.name)
    private readonly appConnectionModel: Model<AppConnectionDocument>,
    private readonly webhookService: WebhookService,
  ) {}

  /** Deletes the account's Zapier webhooks if no Zapier key is live. Returns how many. */
  async removeIfDisconnected(userId: unknown): Promise<number> {
    const webhooks = (
      await this.webhookSubscriptionModel
        .find(
          {
            user: userId as any,
            createdByClientKey: ZAPIER_CLIENT_KEY,
            deletedAt: null,
          },
          '_id deliveryUrl createdByClientKey appDeliveryUrl',
        )
        .lean()
    ).filter(isZapierWebhook)
    if (webhooks.length === 0 || (await this.hasLiveKey(userId))) return 0

    let removed = 0
    for (const webhook of webhooks) {
      try {
        await this.webhookService.remove({
          user: { _id: userId },
          webhookId: String(webhook._id),
          // The owner may have saved another address since the read
          deliveryUrl: webhook.deliveryUrl,
        })
        removed++
      } catch (error) {
        this.logger.warn(
          `Zapier webhook ${webhook._id} was not deleted: ${error?.message}`,
        )
      }
    }
    return removed
  }

  private async hasLiveKey(userId: unknown): Promise<boolean> {
    const connections = await this.appConnectionModel
      .find({ user: userId as any, clientKey: ZAPIER_CLIENT_KEY }, '_id')
      .lean()
    if (connections.length === 0) return false
    return !!(await this.apiKeyModel.exists({
      user: userId as any,
      source: APP_CONNECTION_KEY_SOURCE,
      appConnection: { $in: connections.map((connection) => connection._id) },
      revokedAt: null,
    }))
  }

  // 04:45, after the 04:35 clean-up of app connection keys. Covers a key
  // that clean-up ended, and a Disconnect whose delete failed.
  @Cron('0 45 4 * * *')
  async removeDisconnected() {
    try {
      const userIds = await this.webhookSubscriptionModel.distinct('user', {
        createdByClientKey: ZAPIER_CLIENT_KEY,
        deletedAt: null,
      })
      let removed = 0
      for (const userId of userIds) {
        try {
          removed += await this.removeIfDisconnected(userId)
        } catch (error) {
          // No message: it can hold data of the account
          this.logger.error(
            `Zapier webhook clean-up failed for one account: ${error?.name}`,
          )
        }
      }
      if (removed > 0) {
        this.logger.log(
          `Deleted ${removed} webhooks of disconnected Zapier apps`,
        )
      }
    } catch (error) {
      this.logger.error(`Zapier webhook clean-up failed: ${error?.message}`)
    }
  }
}
