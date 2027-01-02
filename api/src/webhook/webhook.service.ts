import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { Model, Types } from 'mongoose'
import {
  WebhookSubscription,
  WebhookSubscriptionDocument,
} from './schemas/webhook-subscription.schema'
import { InjectModel } from '@nestjs/mongoose'
import { WebhookEvent } from './webhook-event.enum'
import { deviceEventPayload } from './device-event-payload'
import {
  deliveryHost,
  isAppAddressChanged,
  isN8nTestUrl,
  isOwnApiUrl,
} from './webhook-address'
import {
  WebhookNotification,
  WebhookNotificationDocument,
} from './schemas/webhook-notification.schema'
import axios from 'axios'
import * as http from 'http'
import * as https from 'https'
import { Readable } from 'stream'
import { lookup as dnsLookup } from 'dns'
import { BlockList, isIP, LookupFunction } from 'net'
import { Cron } from '@nestjs/schedule'
import * as crypto from 'crypto'
import mongoose from 'mongoose'
import { SMS } from '../gateway/schemas/sms.schema'
import { Device, DeviceDocument } from '../gateway/schemas/device.schema'
import { presentSimUsed, simFieldsOfSms } from '../gateway/sim'
import { resolveSimUsedReport } from '../gateway/sim-report'
import { smsErrorFields } from '../gateway/sms-errors'
import { WebhookQueueService } from './queue/webhook-queue.service'
import { MailService } from '../mail/mail.service'
import { appPublicUrl } from '../mail/email-links'
import { firstName } from '../mail/first-name'
import { skipReason } from '../mail/email-eligibility'
import { UsersService } from '../users/users.service'
import {
  BillingService,
  defaultWebhookLimit,
} from '../billing/billing.service'
import { MonitoredJob, pingJob } from '../common/job-monitor'
import {
  isZapierHookUrl,
  isZapierWebhook,
  ZAPIER_CLIENT_KEY,
} from '../app-connections/zapier-app'

// Longer than the 60 second delivery timeout cap, so an attempt in flight keeps its claim.
const DELIVERY_CLAIM_MS = 5 * 60 * 1000

const ZAPIER_HOOK_ENDED_TIMEOUT_MS = 10 * 1000
const ZAPIER_ZAPS_URL = 'https://zapier.com/app/zaps'

const MAX_DELIVERY_ATTEMPTS = 10
// A 3xx, or a 4xx other than 429
const MAX_REFUSED_ATTEMPTS = 3
// A 429 ends after about 1.3 days. The 10th attempt comes after the 30 days
// that the retry sweep and the auto-disable job look back, so a webhook that
// always answers 429 would never be paused.
const MAX_RATE_LIMITED_ATTEMPTS = 7

const GONE_NOTE = 'Deleted: the address answered 410 (gone).'

// Stored response body length. Reading 4 bytes per char always fills it from UTF-8.
const RESPONSE_BODY_MAX_CHARS = 1000
const RESPONSE_BODY_MAX_BYTES = 4 * RESPONSE_BODY_MAX_CHARS

const isReadable = (data: unknown): data is Readable =>
  !!data &&
  typeof (data as Readable).on === 'function' &&
  typeof (data as Readable).destroy === 'function'

// Reads the start of a response body, then closes the stream. Rejects when the signal aborts first.
function readBodyHead(
  stream: Readable,
  signal: AbortSignal,
  timeoutMessage: string,
): Promise<{ text: string; complete: boolean }> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let done = false

    const finish = (error?: Error, complete = false) => {
      if (done) return
      done = true
      stream.off('data', onData)
      stream.off('end', onEnd)
      stream.off('error', onError)
      signal.removeEventListener('abort', onAbort)
      // Late errors from the closed stream must not crash the process.
      stream.on('error', () => undefined)
      stream.destroy()
      if (error) return reject(error)
      const head = Buffer.concat(chunks).subarray(0, RESPONSE_BODY_MAX_BYTES)
      resolve({ text: head.toString('utf8'), complete })
    }
    const onData = (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      chunks.push(buffer)
      size += buffer.length
      if (size >= RESPONSE_BODY_MAX_BYTES) finish()
    }
    const onEnd = () => finish(undefined, true)
    const onError = (error: Error) => finish(error)
    const onAbort = () => finish(new Error(timeoutMessage))

    if (signal.aborted) return onAbort()
    signal.addEventListener('abort', onAbort)
    stream.on('data', onData)
    stream.on('end', onEnd)
    stream.on('error', onError)
  })
}

// Same text a fully buffered axios response stored: JSON is re-serialized, other text kept as is.
async function responseBodyText(
  data: unknown,
  signal: AbortSignal,
  timeoutMessage: string,
  isError: boolean,
): Promise<string> {
  const serialize = (value: unknown) => {
    if (typeof value === 'string') {
      return value.substring(0, RESPONSE_BODY_MAX_CHARS)
    }
    const json = JSON.stringify(isError ? value || {} : value) ?? ''
    return json.substring(0, RESPONSE_BODY_MAX_CHARS)
  }
  if (!isReadable(data)) return serialize(data)

  const head = await readBodyHead(data, signal, timeoutMessage)
  const { complete } = head
  // axios strips a leading UTF-8 BOM before parsing.
  const text = head.text.replace(/^\uFEFF/, '')
  if (!complete || text === '') return serialize(text)
  try {
    return serialize(JSON.parse(text))
  } catch {
    return serialize(text)
  }
}

const MAX_WEBHOOK_DEVICES = 50
const OBJECT_ID = /^[0-9a-f]{24}$/i

// Joined documents in delivery history carry fields this endpoint must not
// expose. Drop them from the response.
export const NOTIFICATION_SECRET_FIELDS = {
  'webhookSubscriptionData.signingSecret': 0,
  'webhookSubscriptionData.createdByClientKey': 0,
  'webhookSubscriptionData.appDeliveryUrl': 0,
  deviceRef: 0,
} as const

// The only device fields delivery history shows; nothing else of the device is joined
export const NOTIFICATION_DEVICE_FIELDS = {
  _id: 0,
  name: 1,
  brand: 1,
  model: 1,
} as const

// Delivery status rules. A field the document never set counts as null; in an
// aggregation expression a missing field is not equal to null, hence $ifNull.
export const NOTIFICATION_STATUS_EXPRESSION = {
  $switch: {
    branches: [
      {
        case: { $ne: [{ $ifNull: ['$deliveredAt', null] }, null] },
        then: 'delivered',
      },
      {
        case: {
          $or: [
            { $ne: [{ $ifNull: ['$deliveryAttemptAbortedAt', null] }, null] },
            { $gte: ['$deliveryAttemptCount', 10] },
          ],
        },
        then: 'failed',
      },
      {
        case: {
          $and: [
            { $gt: ['$deliveryAttemptCount', 0] },
            { $lt: ['$deliveryAttemptCount', 10] },
          ],
        },
        then: 'retrying',
      },
    ],
    default: 'pending',
  },
}

// The same rules as query predicates, so the status filter runs in $match.
// In a query, `null` matches a missing field.
export const NOTIFICATION_STATUS_FILTERS: Record<string, Record<string, any>> = {
  delivered: { deliveredAt: { $ne: null } },
  failed: {
    deliveredAt: null,
    $or: [
      { deliveryAttemptAbortedAt: { $ne: null } },
      { deliveryAttemptCount: { $gte: 10 } },
    ],
  },
  retrying: {
    deliveredAt: null,
    deliveryAttemptAbortedAt: null,
    deliveryAttemptCount: { $gt: 0, $lt: 10 },
  },
  pending: {
    deliveredAt: null,
    deliveryAttemptAbortedAt: null,
    deliveryAttemptCount: { $not: { $gt: 0 } },
  },
}

const blockedAddresses = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  blockedAddresses.addSubnet(address, prefix, 'ipv4')
}
for (const [address, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fe80::', 10],
  ['fec0::', 10],
  ['fc00::', 7],
] as const) {
  blockedAddresses.addSubnet(address, prefix, 'ipv6')
}

/**
 * Endpoints can carry a token in the query or in userinfo, so the emails about
 * webhooks of connected apps only ever show origin and path.
 */
export const redactDeliveryUrl = (deliveryUrl: string): string => {
  if (!deliveryUrl) {
    return ''
  }
  try {
    const url = new URL(deliveryUrl)
    return `${url.protocol}//${url.host}${url.pathname}`
  } catch {
    return '[unparseable url]'
  }
}

@Injectable()
export class WebhookService {
  constructor(
    @InjectModel(WebhookSubscription.name)
    private webhookSubscriptionModel: Model<WebhookSubscriptionDocument>,
    @InjectModel(WebhookNotification.name)
    private webhookNotificationModel: Model<WebhookNotificationDocument>,
    private webhookQueueService: WebhookQueueService,
    private mailService: MailService,
    private usersService: UsersService,
    private billingService: BillingService,
    @InjectModel(Device.name)
    private deviceModel: Model<DeviceDocument>,
  ) {}

  // A webhook can be limited to some devices; none means every device. Every
  // new id must be a device of this account, so a subscription never points at
  // someone else's device. Ids in `kept` (already on the subscription) skip the
  // lookup, so a removed device does not block other edits.
  private async resolveDeviceIds(
    user: { _id: any },
    deviceIds: unknown,
    kept: string[] = [],
  ): Promise<Types.ObjectId[]> {
    if (deviceIds === undefined || deviceIds === null) return []
    // No global ValidationPipe, so non-strings (operator objects) stop here.
    if (
      !Array.isArray(deviceIds) ||
      deviceIds.length > MAX_WEBHOOK_DEVICES ||
      !deviceIds.every((id) => typeof id === 'string' && OBJECT_ID.test(id))
    ) {
      throw new HttpException('Invalid deviceIds', HttpStatus.BAD_REQUEST)
    }
    const ids = [...new Set(deviceIds.map((id: string) => id.toLowerCase()))]
    const newIds = ids.filter((id) => !kept.includes(id))
    if (newIds.length > 0) {
      const owned = await this.deviceModel.countDocuments({
        _id: { $in: newIds },
        user: user._id,
      })
      if (owned !== newIds.length) {
        throw new HttpException('Device not found', HttpStatus.NOT_FOUND)
      }
    }
    return ids.map((id) => new mongoose.Types.ObjectId(id))
  }

  async findOne({ user, webhookId }) {
    const webhook = await this.webhookSubscriptionModel.findOne({
      _id: webhookId,
      user: user._id,
      deletedAt: null,
    })

    if (!webhook) {
      throw new HttpException('Subscription not found', HttpStatus.NOT_FOUND)
    }
    return webhook
  }

  async findWebhooksForUser({ user }) {
    return await this.webhookSubscriptionModel.find({
      user: user._id,
      deletedAt: null,
    })
  }
  async findWebhookNotificationsForUser({
    user,
    page = 1,
    limit = 10,
    eventType,
    status,
    start,
    end,
    deviceId,
    webhookSubscriptionId,
  }: {
    user: any
    page?: number | string
    limit?: number | string
    eventType?: string
    status?: string
    start?: Date | string
    end?: Date | string
    deviceId?: string
    webhookSubscriptionId?: string
  }): Promise<{ data: any[]; meta: any }> {
    // History is shown for every webhook subscription the user owns, including
    // soft-deleted ones, so the historical record is preserved even after the
    // user removes a webhook.
    const userSubscriptionIds = await this.webhookSubscriptionModel.distinct(
      '_id',
      { user: user._id },
    )

    if (userSubscriptionIds.length === 0) {
      const limitNum = Math.max(1, Number.parseInt(limit?.toString() ?? '10') || 10)
      return {
        data: [],
        meta: {
          page: 1,
          limit: limitNum,
          total: 0,
          totalPages: 0,
        },
      }
    }

    let allowedSubscriptionIds = userSubscriptionIds
    if (webhookSubscriptionId) {
      if (!mongoose.Types.ObjectId.isValid(webhookSubscriptionId)) {
        throw new HttpException(
          'Invalid webhookSubscriptionId',
          HttpStatus.BAD_REQUEST,
        )
      }
      const requested = new mongoose.Types.ObjectId(webhookSubscriptionId)
      const owns = userSubscriptionIds.some((id: any) =>
        id.equals ? id.equals(requested) : id.toString() === requested.toString(),
      )
      if (!owns) {
        throw new HttpException(
          'Subscription not found',
          HttpStatus.NOT_FOUND,
        )
      }
      allowedSubscriptionIds = [requested] as any
    }

    const matchStage: any = {
      webhookSubscription: { $in: allowedSubscriptionIds },
    }

    if (eventType !== undefined && eventType !== '') {
      // Query strings can carry objects (eventType[$ne]=x); accept known event names only.
      if (
        typeof eventType !== 'string' ||
        !Object.values(WebhookEvent).includes(eventType as WebhookEvent)
      ) {
        throw new HttpException('Invalid eventType', HttpStatus.BAD_REQUEST)
      }
      matchStage.event = eventType
    }

    if (
      start &&
      end &&
      !Number.isNaN(new Date(start).getTime()) &&
      !Number.isNaN(new Date(end).getTime())
    ) {
      matchStage.createdAt = { $gte: new Date(start), $lte: new Date(end) }
    }


    const pageNum = Math.max(1, Number.parseInt(page.toString()) || 1)
    const limitNum = Math.max(1, Number.parseInt(limit.toString()) || 10)
    const skip = (pageNum - 1) * limitNum

    if (status) {
      const statusFilter =
        typeof status === 'string' &&
        Object.prototype.hasOwnProperty.call(NOTIFICATION_STATUS_FILTERS, status)
          ? NOTIFICATION_STATUS_FILTERS[status]
          : undefined
      if (!statusFilter) {
        return {
          data: [],
          meta: { page: pageNum, limit: limitNum, total: 0, totalPages: 0 },
        }
      }
      Object.assign(matchStage, statusFilter)
    }

    if (deviceId) {
      if (!mongoose.Types.ObjectId.isValid(deviceId)) {
        throw new HttpException(
          'Invalid deviceId',
          HttpStatus.BAD_REQUEST,
        )
      }

      // Copied from sms.device when the notification is created.
      matchStage['payload.deviceId'] = new mongoose.Types.ObjectId(deviceId)
    }

    // Filter, sort and page first, so the lookups run for one page only.
    const [total, data] = await Promise.all([
      this.webhookNotificationModel.countDocuments(matchStage),
      this.webhookNotificationModel.aggregate([
        { $match: matchStage },
        { $sort: { createdAt: -1, _id: -1 } },
        { $skip: skip },
        { $limit: limitNum },
        {
          $lookup: {
            from: 'sms',
            localField: 'sms',
            foreignField: '_id',
            as: 'smsData',
          },
        },
        { $unwind: { path: '$smsData', preserveNullAndEmptyArrays: true } },
        // A device event has no message, only the device in its payload
        {
          $addFields: {
            deviceRef: { $ifNull: ['$smsData.device', '$payload.deviceId'] },
          },
        },
        {
          $lookup: {
            from: 'devices',
            localField: 'deviceRef',
            foreignField: '_id',
            pipeline: [{ $project: NOTIFICATION_DEVICE_FIELDS }],
            as: 'deviceData',
          },
        },
        { $unwind: { path: '$deviceData', preserveNullAndEmptyArrays: true } },
        {
          $lookup: {
            from: 'webhooksubscriptions',
            localField: 'webhookSubscription',
            foreignField: '_id',
            as: 'webhookSubscriptionData',
          },
        },
        {
          $unwind: {
            path: '$webhookSubscriptionData',
            preserveNullAndEmptyArrays: true,
          },
        },
        { $addFields: { computedStatus: NOTIFICATION_STATUS_EXPRESSION } },
        { $project: NOTIFICATION_SECRET_FIELDS },
      ]),
    ])

    const totalPages = Math.ceil(total / limitNum)

    return {
      data: data.map((item) =>
        item.smsData
          ? {
              ...item,
              smsData: { ...item.smsData, ...simFieldsOfSms(item.smsData) },
            }
          : item,
      ),
      meta: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages,
      },
    }
  }
  async create({
    user,
    createWebhookDto,
    createdByApiKey,
    createdByClientKey,
  }: {
    user: any
    createWebhookDto: any
    createdByApiKey?: Types.ObjectId
    createdByClientKey?: string
  }) {
    const { name, events, deliveryUrl, signingSecret, deviceIds } =
      createWebhookDto

    this.validateDeliveryUrl(deliveryUrl)
    this.refuseOwnApiUrl(deliveryUrl)

    // validate signing secret
    if (!signingSecret || signingSecret.length < 20) {
      throw new HttpException('Invalid signing secret', HttpStatus.BAD_REQUEST)
    }

    if (!Array.isArray(events) || events.length === 0) {
      throw new HttpException(
        'Choose atleast one event to receive',
        HttpStatus.BAD_REQUEST,
      )
    }

    if (!events.every((event) => Object.values(WebhookEvent).includes(event))) {
      throw new HttpException('Invalid event type', HttpStatus.BAD_REQUEST)
    }

    const subscriptionDeviceIds = await this.resolveDeviceIds(user, deviceIds)

    const webhookLimit = await this.getWebhookLimit(user._id)
    if (webhookLimit !== -1) {
      const existingCount = await this.webhookSubscriptionModel.countDocuments({
        user: user._id,
        deletedAt: null,
      })
      if (existingCount >= webhookLimit) {
        throw new HttpException(
          {
            message: `Your plan allows up to ${webhookLimit} webhook subscription${webhookLimit === 1 ? '' : 's'} and you have ${existingCount}. Delete one, upgrade your plan, or contact support@textbee.dev for a higher limit.`,
            hasReachedLimit: true,
            webhookLimit,
            webhookCount: existingCount,
          },
          HttpStatus.BAD_REQUEST,
        )
      }
    }

    // TODO: Encrypt signing secret
    // const webhookSignatureKey = process.env.WEBHOOK_SIGNATURE_KEY
    // const encryptedSigningSecret = encrypt(signingSecret, webhookSignatureKey)

    const webhookSubscription = await this.webhookSubscriptionModel.create({
      user: user._id,
      name: this.normalizeName(name),
      events,
      deliveryUrl,
      signingSecret,
      deviceIds: subscriptionDeviceIds,
      ...(createdByApiKey && { createdByApiKey }),
      ...(createdByClientKey && { createdByClientKey }),
    })

    return webhookSubscription
  }

  async update({
    user,
    webhookId,
    updateWebhookDto,
    callerClientKey,
    beforeChange,
  }: {
    user: any
    webhookId: string
    updateWebhookDto: any
    // The clientKey of the connected app that makes the change, if one does
    callerClientKey?: string
    // Checks the stored webhook this update writes over. It may return
    // fields that must still hold when the change is saved.
    beforeChange?: (
      current: any,
    ) => Promise<Record<string, unknown> | undefined>
  }) {
    const webhookSubscription = await this.webhookSubscriptionModel.findOne({
      _id: webhookId,
      user: user._id,
      deletedAt: null,
    })

    if (!webhookSubscription) {
      throw new HttpException('Subscription not found', HttpStatus.NOT_FOUND)
    }

    const mustStillHold = await beforeChange?.(webhookSubscription)
    if (mustStillHold) {
      // Added to the save filter, so a concurrent change fails the save
      webhookSubscription.$where = { ...mustStillHold }
    }

    const before = {
      _id: webhookSubscription._id,
      isActive: webhookSubscription.isActive,
      deliveryUrl: webhookSubscription.deliveryUrl,
      createdByClientKey: webhookSubscription.createdByClientKey,
      appDeliveryUrl: webhookSubscription.appDeliveryUrl,
    }

    if (updateWebhookDto.hasOwnProperty('isActive')) {
      const nextIsActive = updateWebhookDto.isActive
      const wasActive = webhookSubscription.isActive
      webhookSubscription.isActive = updateWebhookDto.isActive

      // If the user is re-enabling an auto-disabled webhook, give it a grace
      // window so the next cron run doesn't immediately disable it again based
      // on historical failures still in the lookback window.
      if (wasActive === false && nextIsActive === true) {
        webhookSubscription.lastEnabledAt = new Date()
      }
    }

    if (updateWebhookDto.hasOwnProperty('name')) {
      webhookSubscription.name = this.normalizeName(updateWebhookDto.name)
    }

    if (updateWebhookDto.hasOwnProperty('deliveryUrl')) {
      this.validateDeliveryUrl(updateWebhookDto.deliveryUrl)
      // The dashboard sends every field, so an address that did not change
      // must not stop other edits
      if (updateWebhookDto.deliveryUrl !== webhookSubscription.deliveryUrl) {
        this.refuseOwnApiUrl(updateWebhookDto.deliveryUrl)
        if (webhookSubscription.createdByClientKey) {
          webhookSubscription.appDeliveryUrl ??= before.deliveryUrl
          if (callerClientKey === webhookSubscription.createdByClientKey) {
            webhookSubscription.appDeliveryUrl = undefined
          }
        }
      }
      webhookSubscription.deliveryUrl = updateWebhookDto.deliveryUrl
    }

    // if there is a valid uuid signing secret, update it
    if (
      updateWebhookDto.hasOwnProperty('signingSecret') &&
      updateWebhookDto.signingSecret.length < 20
    ) {
      throw new HttpException('Invalid signing secret', HttpStatus.BAD_REQUEST)
    } else if (updateWebhookDto.hasOwnProperty('signingSecret')) {
      webhookSubscription.signingSecret = updateWebhookDto.signingSecret
    }

    if (
      updateWebhookDto.hasOwnProperty('events') &&
      updateWebhookDto.events.length === 0
    ) {
      throw new HttpException(
        'Choose atleast one event to receive',
        HttpStatus.BAD_REQUEST,
      )
    } else if (updateWebhookDto.hasOwnProperty('events')) {
      if (
        !updateWebhookDto.events.every((event: string) =>
          Object.values(WebhookEvent).includes(event as WebhookEvent),
        )
      ) {
        throw new HttpException('Invalid event type', HttpStatus.BAD_REQUEST)
      }
      webhookSubscription.events = updateWebhookDto.events
    }

    // null or [] clears the limit. Ids already on the subscription are kept
    // even if the device was removed, so other edits still save.
    if (updateWebhookDto.hasOwnProperty('deviceIds')) {
      webhookSubscription.deviceIds = await this.resolveDeviceIds(
        user,
        updateWebhookDto.deviceIds,
        (webhookSubscription.deviceIds ?? []).map((id) => String(id)),
      )
    }
    try {
      await webhookSubscription.save()
    } catch (error) {
      // A filter miss is DocumentNotFoundError, or VersionError when an
      // array change made the save versioned
      if (
        error instanceof mongoose.Error.DocumentNotFoundError ||
        error instanceof mongoose.Error.VersionError
      ) {
        throw new HttpException(
          'The subscription changed while this update was saved. Read it again and retry.',
          HttpStatus.CONFLICT,
        )
      }
      throw error
    }

    if (before.isActive === true && webhookSubscription.isActive !== true) {
      this.tellZapierHookEnded(before, callerClientKey)
    }

    return webhookSubscription
  }

  async remove({
    user,
    webhookId,
    deliveryUrl,
    callerClientKey,
    beforeDelete,
  }: {
    user: { _id: any }
    webhookId: string
    // When set, a webhook that has another address by now is not deleted
    deliveryUrl?: string
    // The clientKey of the connected app that makes the delete, if one does
    callerClientKey?: string
    // Checks the stored webhook, and throws to refuse the delete
    beforeDelete?: (current: any) => Promise<void>
  }) {
    if (beforeDelete) {
      await beforeDelete(await this.findOne({ user, webhookId }))
    }
    const removed = await this.webhookSubscriptionModel.findOneAndUpdate(
      {
        _id: webhookId,
        user: user._id,
        deletedAt: null,
        ...(deliveryUrl !== undefined && { deliveryUrl }),
      },
      {
        $set: { deletedAt: new Date(), isActive: false },
      },
      { returnDocument: 'before' },
    )

    if (!removed) {
      throw new HttpException('Subscription not found', HttpStatus.NOT_FOUND)
    }

    // A webhook that was off already ended for Zapier when it was turned off
    if (removed.isActive === true) {
      this.tellZapierHookEnded(removed, callerClientKey)
    }

    return { success: true }
  }

  /**
   * Queues the call that tells Zapier one of its webhooks ended here, so
   * Zapier pauses the Zap. Skipped when Zapier ended it itself. Never throws
   * and is never awaited: neither Zapier nor the queue may hold up a request.
   */
  private tellZapierHookEnded(
    webhook: {
      _id?: unknown
      deliveryUrl?: string
      createdByClientKey?: string
      appDeliveryUrl?: string
    },
    callerClientKey?: string,
  ): void {
    if (callerClientKey === ZAPIER_CLIENT_KEY || !isZapierWebhook(webhook)) {
      return
    }
    this.webhookQueueService
      .addZapierHookEndedJob(String(webhook._id), webhook.deliveryUrl)
      .catch((error) =>
        console.error(
          `Could not queue the end of Zapier webhook ${webhook._id}:`,
          error?.message,
        ),
      )
  }

  /** One DELETE to the hook address, with no retry and no redirect. Never throws. */
  async sendZapierHookEnded(
    webhookId: string,
    deliveryUrl: string,
  ): Promise<void> {
    if (!isZapierHookUrl(deliveryUrl)) return
    try {
      const response = await axios.delete(deliveryUrl, {
        timeout: ZAPIER_HOOK_ENDED_TIMEOUT_MS,
        // axios timeout only limits idle time, so cap the whole call
        signal: AbortSignal.timeout(ZAPIER_HOOK_ENDED_TIMEOUT_MS),
        responseType: 'stream',
        maxRedirects: 0,
        validateStatus: () => true,
        proxy: false,
        httpAgent: this.deliveryHttpAgent,
        httpsAgent: this.deliveryHttpsAgent,
      })
      if (isReadable(response.data)) {
        response.data.on('error', () => undefined)
        response.data.destroy()
      }
      if (response.status >= 400) {
        console.log(
          `Zapier answered ${response.status} to the end of webhook ${webhookId}`,
        )
      }
    } catch (error) {
      console.log(
        `Could not tell Zapier that webhook ${webhookId} ended: ${error?.message}`,
      )
    }
  }

  // Deletes a webhook after a 410 from an address that the app which added it
  // also set. False when it stays. A webhook without createdByClientKey stays:
  // nothing tells who set its address.
  private async removeGoneAppWebhook(
    webhook: WebhookSubscriptionDocument,
  ): Promise<boolean> {
    if (!webhook.createdByClientKey || isAppAddressChanged(webhook)) {
      return false
    }
    try {
      const result = await this.webhookSubscriptionModel.updateOne(
        {
          _id: webhook._id,
          // The address may have changed since the delivery was sent
          deliveryUrl: webhook.deliveryUrl,
          deletedAt: null,
        },
        {
          $set: { deletedAt: new Date(), isActive: false },
          $push: { notes: { at: new Date(), text: GONE_NOTE } },
        },
      )
      return result.matchedCount > 0
    } catch (error) {
      console.error(
        `Could not delete webhook ${webhook._id} after a 410:`,
        error?.message,
      )
      return false
    }
  }

  private normalizeName(name?: string): string | undefined {
    if (typeof name !== 'string') return undefined
    const trimmed = name.trim()
    if (!trimmed) return undefined
    return trimmed.slice(0, 64)
  }

  // Subscription override, then plan, then MAX_WEBHOOKS_PER_USER. -1 means
  // unlimited. If the lookup itself fails, ask the caller to retry instead of
  // applying a default that may be lower than the user's plan.
  private async getWebhookLimit(userId: Types.ObjectId | string): Promise<number> {
    try {
      const limits = await this.billingService.getUserLimits(userId?.toString())
      return limits?.webhookLimit ?? defaultWebhookLimit()
    } catch (error) {
      console.error('getWebhookLimit: failed to load limits', error)
      throw new HttpException(
        'Could not check your webhook limit. Please try again.',
        HttpStatus.SERVICE_UNAVAILABLE,
      )
    }
  }

  private validateDeliveryUrl(deliveryUrl: string): void {
    let parsed: URL
    try {
      parsed = new URL(deliveryUrl)
    } catch (e) {
      throw new HttpException('Invalid delivery URL', HttpStatus.BAD_REQUEST)
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new HttpException(
        'Delivery URL must use http or https',
        HttpStatus.BAD_REQUEST,
      )
    }

    if (this.isPrivateOrLoopbackHost(parsed.hostname)) {
      throw new HttpException(
        'Delivery URL host is not allowed',
        HttpStatus.BAD_REQUEST,
      )
    }
  }

  // Only for a new address. Saved webhooks keep the checks made at delivery.
  private refuseOwnApiUrl(deliveryUrl: string): void {
    if (isOwnApiUrl(deliveryUrl)) {
      throw new HttpException(
        "This is textbee's own address. Enter the address of the app or tool that should receive your messages.",
        HttpStatus.BAD_REQUEST,
      )
    }
  }

  private isPrivateOrLoopbackHost(rawHost: string): boolean {
    if (!rawHost) return true
    const host = rawHost.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')

    // Allow the bypass to be opted out for local development / self-hosting.
    if (process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS === 'true') {
      return false
    }

    if (host === 'localhost' || host.endsWith('.localhost')) return true
    if (host === 'broadcasthost') return true

    return this.isBlockedIpAddress(host)
  }

  // Returns false for anything that is not an IP literal.
  private isBlockedIpAddress(rawIp: string): boolean {
    const ip = rawIp.toLowerCase().replace(/^\[/, '').replace(/\]$/, '')
    const family = isIP(ip)
    if (family === 0) return false
    return blockedAddresses.check(ip, family === 6 ? 'ipv6' : 'ipv4')
  }

  // Checks every resolved address at connect time, including redirects.
  private readonly guardedLookup: LookupFunction = (
    hostname,
    options,
    callback,
  ) => {
    const cb = (typeof options === 'function' ? options : callback) as (
      ...args: any[]
    ) => void
    const opts = typeof options === 'object' && options ? options : {}

    dnsLookup(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return cb(err)
      const list = Array.isArray(addresses) ? addresses : [addresses]
      if (process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS !== 'true') {
        for (const a of list) {
          if (this.isBlockedIpAddress(a.address)) {
            return cb(
              new Error('Delivery URL resolves to a disallowed address'),
            )
          }
        }
      }
      if (list.length === 0) return cb(new Error('Delivery URL did not resolve'))
      if (opts.all) return cb(null, list)
      cb(null, list[0].address, list[0].family)
    })
  }

  private readonly deliveryHttpAgent = new http.Agent({
    lookup: this.guardedLookup,
  })
  private readonly deliveryHttpsAgent = new https.Agent({
    lookup: this.guardedLookup,
  })

  async deliverNotification({ sms, user, event }) {
    if (!Object.values(WebhookEvent).includes(event)) {
      throw new HttpException('Invalid event type', HttpStatus.BAD_REQUEST)
    }

    // sms.device is an id, or the device document when the caller populated it.
    const smsDevice: any = sms.device
    const smsDeviceId = smsDevice?._id ?? smsDevice

    // A subscription limited to devices only matches messages from one of them.
    const webhookSubscriptions = await this.webhookSubscriptionModel.find({
      user: user._id,
      events: { $in: [event] },
      isActive: true,
      deletedAt: null,
      $or: [
        { deviceIds: { $exists: false } },
        { deviceIds: { $size: 0 } },
        ...(smsDeviceId ? [{ deviceIds: smsDeviceId }] : []),
      ],
    })

    if (webhookSubscriptions.length === 0) {
      return
    }

    // A repeated status report must not notify the same endpoint twice.
    // UNKNOWN_STATE covers several different statuses, so each one still goes out.
    const alreadyNotified = new Set(
      event === WebhookEvent.UNKNOWN_STATE
        ? []
        : (
            await this.webhookNotificationModel.distinct('webhookSubscription', {
              sms: sms._id,
              event,
              webhookSubscription: {
                $in: webhookSubscriptions.map((s) => s._id),
              },
              deliveryAttemptAbortedAt: null,
            })
          ).map(String),
    )
    const pending = webhookSubscriptions.filter(
      (subscription) => !alreadyNotified.has(String(subscription._id)),
    )

    // Fan out: one notification + one queue job per matching subscription.
    // Use allSettled so a single failed enqueue does not block the others.
    const results = await Promise.allSettled(
      pending.map((subscription) =>
        this.createAndEnqueueNotification({ subscription, sms, event }),
      ),
    )

    for (const result of results) {
      if (result.status === 'rejected') {
        console.log(
          `Failed to fan-out webhook notification for user ${user._id}, event ${event}:`,
          result.reason,
        )
      }
    }
  }

  private async createAndEnqueueNotification({
    subscription,
    sms,
    event,
  }: {
    subscription: WebhookSubscriptionDocument
    sms: SMS
    event: WebhookEvent
  }) {
    const idempotencyKey = crypto.randomUUID()
    const deliveryUrlSnapshot = subscription.deliveryUrl

    let payload: Record<string, any> = {
      smsId: sms._id,
      message: sms.message,
      deviceId: sms.device,
      webhookSubscriptionId: subscription._id,
      webhookEvent: event,
      idempotencyKey,
      // Absent on messages stored before the field existed
      ...(sms.contactNumber && { contactNumber: sms.contactNumber }),
    }

    switch (event) {
      case WebhookEvent.MESSAGE_RECEIVED:
        payload = {
          ...payload,
          sender: sms.sender,
          receivedAt: sms.receivedAt,
        }
        break

      case WebhookEvent.MESSAGE_DELIVERED:
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
          sentAt: sms.sentAt,
          deliveredAt: sms.deliveredAt,
        }
        break

      case WebhookEvent.MESSAGE_SENT:
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
          sentAt: sms.sentAt,
        }
        break

      case WebhookEvent.MESSAGE_FAILED: {
        // Same text as the API returns; the stored text stays as it was
        const { errorMessage, errorName, deviceMessage, docsUrl } =
          smsErrorFields(sms)
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
          errorCode: sms.errorCode,
          errorMessage: errorMessage ?? sms.errorMessage,
          ...(errorName && { errorName }),
          ...(deviceMessage && { deviceMessage }),
          ...(docsUrl && { docsUrl }),
          failedAt: sms.failedAt,
        }
        break
      }

      case WebhookEvent.UNKNOWN_STATE:
        payload = {
          ...payload,
          smsBatchId: sms.smsBatch,
          status: sms.status,
          recipient: sms.recipient,
        }
        break
    }

    // Absent until the phone reports it, so older apps keep the old payload
    const simUsed = resolveSimUsedReport({ simUsed: sms.simUsed })
    if (simUsed) {
      payload.simUsed = presentSimUsed(simUsed)
    }

    await this.storeAndEnqueue({
      subscription,
      event,
      payload,
      sms,
      idempotencyKey,
      deliveryUrl: deliveryUrlSnapshot,
    })
  }

  /**
   * DEVICE_OFFLINE or DEVICE_ONLINE to every active subscription of the
   * account that asked for it. A subscription limited to devices gets the
   * events of those devices only. Answers how many deliveries were stored
   * and queued.
   */
  async deliverDeviceEvent({
    userId,
    event,
    deviceId,
    deviceName,
    lastHeartbeat,
    offlineSince,
    occurredAt,
  }: {
    userId: Types.ObjectId
    event: WebhookEvent.DEVICE_OFFLINE | WebhookEvent.DEVICE_ONLINE
    deviceId: Types.ObjectId
    deviceName: string
    lastHeartbeat: Date | null
    offlineSince: Date
    occurredAt: Date
  }): Promise<number> {
    const subscriptions = await this.webhookSubscriptionModel.find({
      user: userId as any,
      events: { $in: [event] },
      isActive: true,
      deletedAt: null,
      $or: [
        { deviceIds: { $exists: false } },
        { deviceIds: { $size: 0 } },
        { deviceIds: { $in: [deviceId] } },
      ],
    })

    const results = await Promise.allSettled(
      subscriptions.map((subscription) => {
        const idempotencyKey = crypto.randomUUID()
        return this.storeAndEnqueue({
          subscription,
          event,
          payload: deviceEventPayload({
            event,
            deviceId,
            deviceName,
            lastHeartbeat,
            offlineSince,
            occurredAt,
            webhookSubscriptionId: subscription._id,
            idempotencyKey,
          }),
          idempotencyKey,
          deliveryUrl: subscription.deliveryUrl,
        })
      }),
    )
    for (const result of results) {
      if (result.status === 'rejected') {
        console.log(
          `Failed to fan-out webhook notification for user ${userId}, event ${event}:`,
          result.reason,
        )
      }
    }
    return results.filter((result) => result.status === 'fulfilled').length
  }

  private async storeAndEnqueue({
    subscription,
    event,
    payload,
    sms,
    idempotencyKey,
    deliveryUrl,
  }: {
    subscription: WebhookSubscriptionDocument
    event: WebhookEvent
    payload: Record<string, any>
    sms?: SMS
    idempotencyKey: string
    deliveryUrl: string
  }) {
    const webhookNotification = await this.webhookNotificationModel.create({
      webhookSubscription: subscription._id,
      event,
      payload,
      ...(sms && { sms }),
      idempotencyKey,
      deliveryUrl,
    })

    try {
      await this.webhookQueueService.addWebhookDeliveryJob(
        webhookNotification._id.toString(),
      )
    } catch (error) {
      // Due now, so the retry cron picks it up instead of it staying pending forever.
      await this.webhookNotificationModel
        .updateOne(
          { _id: webhookNotification._id },
          { $set: { nextDeliveryAttemptAt: new Date() } },
        )
        .catch(() => undefined)
      throw error
    }
  }

  async attemptWebhookDelivery(notificationId: string) {
    const now = new Date()
    // Claims the notification so a duplicate or stale job cannot send it again.
    const webhookNotification =
      await this.webhookNotificationModel.findOneAndUpdate(
        {
          _id: notificationId,
          deliveredAt: null,
          deliveryAttemptAbortedAt: null,
          $or: [
            { nextDeliveryAttemptAt: null },
            { nextDeliveryAttemptAt: { $lte: now } },
          ],
        },
        {
          $set: {
            nextDeliveryAttemptAt: new Date(
              now.getTime() + DELIVERY_CLAIM_MS,
            ),
          },
        },
        { returnDocument: 'after' },
      )

    if (!webhookNotification) {
      console.log(
        `Webhook notification ${notificationId} is missing, delivered, aborted, or not due, skipping`,
      )
      return
    }

    const wsRef = webhookNotification.webhookSubscription
    const webhookSubscriptionId =
      wsRef instanceof Types.ObjectId ? wsRef : wsRef._id!
    const webhookSubscription = await this.webhookSubscriptionModel.findById(
      webhookSubscriptionId,
    )

    if (!webhookSubscription) {
      webhookNotification.deliveryAttemptAbortedAt = now
      await webhookNotification.save()
      console.log(`Webhook subscription not found for ${webhookSubscriptionId}`)
      return
    }

    if (!webhookSubscription.isActive || webhookSubscription.deletedAt) {
      webhookNotification.deliveryAttemptAbortedAt = now
      await webhookNotification.save()
      console.log(
        `Webhook subscription is not deliverable for ${webhookNotification._id} (active=${webhookSubscription.isActive}, deleted=${!!webhookSubscription.deletedAt}), aborting delivery`,
      )
      return
    }

    const deliveryUrl = webhookSubscription?.deliveryUrl
    const signingSecret = webhookSubscription?.signingSecret

    // Sign and send the same string so the signed bytes match the body.
    const body = JSON.stringify(webhookNotification.payload)
    const signature = crypto
      .createHmac('sha256', signingSecret)
      .update(body)
      .digest('hex')
    // Fresh per attempt, so a retry carries a new timestamp.
    const timestamp = Math.floor(Date.now() / 1000).toString()
    const timestampedSignature = crypto
      .createHmac('sha256', signingSecret)
      .update(`${timestamp}.${body}`)
      .digest('hex')

    let httpStatusCode: number | undefined
    let responseBody: string | undefined
    let errorType: 'retryable' | 'non-retryable' | undefined

    const deliveryTimeoutMs = Math.min(
      60000,
      Math.max(10000, parseInt(process.env.WEBHOOK_DELIVERY_TIMEOUT_MS ?? '30000', 10) || 30000),
    )

    // axios timeout only limits idle time, so cap the whole attempt, body read included.
    const deadline = AbortSignal.timeout(deliveryTimeoutMs)
    const timeoutMessage = `timeout of ${deliveryTimeoutMs}ms exceeded`

    try {
      // IP-literal hosts skip the agent lookup, so re-check them here.
      this.validateDeliveryUrl(deliveryUrl)

      const response = await axios.post(deliveryUrl, body, {
        headers: {
          'Content-Type': 'application/json',
          'X-Signature': signature,
          'X-Textbee-Timestamp': timestamp,
          'X-Textbee-Signature': `t=${timestamp},v1=${timestampedSignature}`,
        },
        // Send the signed string as is, without re-serializing it.
        transformRequest: [(data) => data],
        timeout: deliveryTimeoutMs,
        signal: deadline,
        // Stream the body so only its first bytes are read, never the whole of it.
        responseType: 'stream',
        maxRedirects: 5,
        // Redirects to IP literals skip the agent lookup, so check each hop here.
        beforeRedirect: (options: { hostname?: string }) => {
          if (this.isPrivateOrLoopbackHost(options.hostname ?? '')) {
            throw new Error('Delivery redirect points to a disallowed host')
          }
        },
        proxy: false,
        httpAgent: this.deliveryHttpAgent,
        httpsAgent: this.deliveryHttpsAgent,
      })

      httpStatusCode = response.status
      // The receiver accepted the event, so a body that fails to arrive stores as empty.
      responseBody = await responseBodyText(
        response.data,
        deadline,
        timeoutMessage,
        false,
      ).catch(() => '')

      webhookNotification.deliveryAttemptCount += 1
      webhookNotification.lastDeliveryAttemptAt = now
      webhookNotification.nextDeliveryAttemptAt = this.getNextDeliveryAttemptAt(
        webhookNotification.deliveryAttemptCount,
      )
      webhookNotification.deliveredAt = now
      webhookNotification.httpStatusCode = httpStatusCode
      webhookNotification.responseBody = responseBody
      await webhookNotification.save()

      await this.webhookSubscriptionModel.updateOne(
        { _id: webhookSubscription._id },
        {
          $inc: { successfulDeliveryCount: 1, deliveryAttemptCount: 1 },
          $set: { lastDeliverySuccessAt: now },
        },
      )
    } catch (e) {
      const errorMessage =
        !e.response && deadline.aborted && axios.isCancel(e)
          ? timeoutMessage
          : e.message
      // Classify error type
      if (e.response?.status) {
        httpStatusCode = e.response.status
        // The status decides the outcome, so a body that fails to arrive stores as empty.
        responseBody = await responseBodyText(
          e.response.data,
          deadline,
          timeoutMessage,
          true,
        ).catch(() => '')

        // 3xx (redirect not followed) and 4xx are non-retryable, except 429
        // (too many requests). 5xx are retryable.
        if (e.response.status < 500 && e.response.status !== 429) {
          errorType = 'non-retryable'
        } else {
          errorType = 'retryable'
        }
      } else {
        // Network/timeout errors are retryable
        errorType = 'retryable'
        responseBody = errorMessage?.substring(0, 1000)
      }

      webhookNotification.deliveryAttemptCount += 1
      webhookNotification.lastDeliveryAttemptAt = now
      webhookNotification.httpStatusCode = httpStatusCode
      webhookNotification.responseBody = responseBody
      webhookNotification.errorType = errorType

      // 410 from an address that a connected app set means the app is done
      // with the webhook: no retry.
      const gone =
        httpStatusCode === 410 &&
        (await this.removeGoneAppWebhook(webhookSubscription))
      const maxAttempts =
        errorType === 'non-retryable'
          ? MAX_REFUSED_ATTEMPTS
          : httpStatusCode === 429
            ? MAX_RATE_LIMITED_ATTEMPTS
            : MAX_DELIVERY_ATTEMPTS
      if (!gone && webhookNotification.deliveryAttemptCount < maxAttempts) {
        webhookNotification.nextDeliveryAttemptAt = this.getNextDeliveryAttemptAt(
          webhookNotification.deliveryAttemptCount,
        )
      } else {
        webhookNotification.deliveryAttemptAbortedAt = now
        webhookNotification.nextDeliveryAttemptAt = undefined
      }

      await webhookNotification.save()

      await this.webhookSubscriptionModel.updateOne(
        { _id: webhookSubscription._id },
        {
          $inc: { deliveryFailureCount: 1, deliveryAttemptCount: 1 },
          $set: { lastDeliveryFailureAt: now },
        },
      )

      console.log(
        `Failed to deliver webhook notification: ID ${webhookNotification._id}, status code: ${httpStatusCode}, error type: ${errorType}, message: ${errorMessage}`,
      )
    }
  }

  private getNextDeliveryAttemptAt(deliveryAttemptCount: number): Date {
    // Delays in minutes after a failed delivery attempt
    const delaySequence = [
      3, // 3 minutes
      5, // 5 minutes
      30, // 30 minutes
      60, // 1 hour
      360, // 6 hours
      1440, // 1 day
      4320, // 3 days
      10080, // 7 days
      43200, // 30 days
    ]

    // Get the delay in minutes (use last value if attempt count exceeds sequence length)
    const delayInMinutes =
      delaySequence[
        Math.min(deliveryAttemptCount - 1, delaySequence.length - 1)
      ] || delaySequence[delaySequence.length - 1]

    // Convert minutes to milliseconds and add to current time
    return new Date(Date.now() + delayInMinutes * 60 * 1000)
  }

  // Check for notifications that need to be delivered every 5 minutes
  @Cron('0 */5 * * * *')
  async checkForNotificationsToDeliver() {
    try {
      await this.queueDueNotifications()
      pingJob(MonitoredJob.webhookRetrySweep)
    } catch (error) {
      console.error('Webhook retry sweep failed:', error)
    }
  }

  private async queueDueNotifications() {
    const now = new Date()
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60 * 1000)
    const oneMonthAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
    const pendingFilter = {
      deliveredAt: null,
      deliveryAttemptCount: { $lt: 10 },
      deliveryAttemptAbortedAt: null,
      $or: [
        { nextDeliveryAttemptAt: { $lte: fiveMinutesAgo } },
        // A lost first job never sets a retry date. Allow the initial job five
        // minutes to reach a worker before recovering it from the database.
        {
          nextDeliveryAttemptAt: null,
          deliveryAttemptCount: 0,
          createdAt: { $lte: fiveMinutesAgo },
        },
      ],
    }

    // Mark notifications older than one month as aborted so they are no longer retried
    await this.webhookNotificationModel.updateMany(
      {
        ...pendingFilter,
        createdAt: { $lt: oneMonthAgo },
      },
      { $set: { deliveryAttemptAbortedAt: now } },
    )

    const notifications = await this.webhookNotificationModel
      .find({
        ...pendingFilter,
        createdAt: { $gte: oneMonthAgo },
      })
      .sort({ nextDeliveryAttemptAt: 1 })
      .limit(200)

    if (notifications.length === 0) {
      return
    }

    console.log(`Queueing ${notifications.length} webhook notifications for retry`)

    for (const notification of notifications) {
      await this.webhookQueueService.addWebhookDeliveryJob(
        notification._id.toString(),
      )
    }
  }

  private getAutoDisableConfig(): {
    threshold: number
    lookbackDays: number
    minFailureRate: number
  } {
    const threshold = Math.max(
      1,
      parseInt(process.env.WEBHOOK_AUTO_DISABLE_FAILURE_THRESHOLD ?? '50', 10) || 50,
    )
    const lookbackDays = Math.max(
      1,
      Math.min(
        365,
        parseInt(process.env.WEBHOOK_AUTO_DISABLE_LOOKBACK_DAYS ?? '30', 10) || 30,
      ),
    )
    const minFailureRate = Math.min(
      1,
      Math.max(
        0.01,
        parseFloat(process.env.WEBHOOK_AUTO_DISABLE_MIN_FAILURE_RATE ?? '0.50') || 0.5,
      ),
    )
    return { threshold, lookbackDays, minFailureRate }
  }

  @Cron('0 6 * * *')
  async autoDisableSubscriptionsWithHighFailureRate() {
    try {
      await this.disableSubscriptionsWithHighFailureRate()
      pingJob(MonitoredJob.webhookAutoDisable)
    } catch (error) {
      console.error('Webhook auto-disable sweep failed:', error)
    }
  }

  private async disableSubscriptionsWithHighFailureRate() {
    const { threshold, lookbackDays, minFailureRate } = this.getAutoDisableConfig()
    const now = new Date()
    const since = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000)
    const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const graceHours = Math.max(
      0,
      // Default: 30 days
      parseInt(process.env.WEBHOOK_AUTO_DISABLE_GRACE_HOURS ?? '720', 10) || 720,
    )
    const graceSince = new Date(now.getTime() - graceHours * 60 * 60 * 1000)

    const subscriptionCounts = await this.webhookNotificationModel.aggregate<{
      _id: mongoose.Types.ObjectId
      count: number
    }>([
      {
        $addFields: {
          _finalizedAt: {
            $ifNull: ['$lastDeliveryAttemptAt', '$createdAt'],
          },
        },
      },
      {
        $match: {
          deliveredAt: null,
          _finalizedAt: { $gte: since },
          $or: [
            { deliveryAttemptAbortedAt: { $ne: null } },
            { deliveryAttemptCount: { $gte: 10 } },
          ],
        },
      },
      { $group: { _id: '$webhookSubscription', count: { $sum: 1 } } },
      { $match: { count: { $gte: threshold } } },
    ])

    if (subscriptionCounts.length === 0) {
      return
    }

    const subscriptionIds = subscriptionCounts.map((s) => s._id)
    const failureCountBySubscriptionId = new Map(
      subscriptionCounts.map((s) => [s._id.toString(), s.count]),
    )

    const successCounts = await this.webhookNotificationModel.aggregate<{
      _id: mongoose.Types.ObjectId
      count: number
    }>([
      {
        $match: {
          webhookSubscription: { $in: subscriptionIds },
          deliveredAt: { $ne: null, $gte: since },
        },
      },
      { $group: { _id: '$webhookSubscription', count: { $sum: 1 } } },
    ])
    const successCountBySubscriptionId = new Map(
      successCounts.map((s) => [s._id.toString(), s.count]),
    )

    const subscriptionsToDisable: { subscriptionId: string; failureCount: number; successCount: number; totalAttempts: number; failureRatePercent: number }[] = []
    for (const s of subscriptionCounts) {
      const sid = s._id.toString()
      const failureCount = failureCountBySubscriptionId.get(sid) ?? 0
      const successCount = successCountBySubscriptionId.get(sid) ?? 0
      const totalAttempts = failureCount + successCount
      const failureRate = totalAttempts > 0 ? failureCount / totalAttempts : 0
      if (failureRate >= minFailureRate) {
        const failureRatePercent = Math.round(failureRate * 100)
        subscriptionsToDisable.push({
          subscriptionId: sid,
          failureCount,
          successCount,
          totalAttempts,
          failureRatePercent,
        })
      }
    }

    if (subscriptionsToDisable.length === 0) {
      return
    }

    const subscriptionIdSet = new Set(subscriptionsToDisable.map((s) => s.subscriptionId))
    const activeSubscriptions = await this.webhookSubscriptionModel.find({
      _id: { $in: subscriptionIds.filter((id) => subscriptionIdSet.has(id.toString())) },
      isActive: true,
      deletedAt: null,
    })

    const ctaUrlBase = appPublicUrl()
    const disabledInThisRun: {
      subscriptionId: string
      deliveryUrl: string
      failureCount: number
      successCount: number
      totalAttempts: number
      failureRatePercent: number
      lookbackDays: number
      userName: string
      userEmail: string
    }[] = []

    for (const subscription of activeSubscriptions) {
      const stats = subscriptionsToDisable.find(
        (s) => s.subscriptionId === subscription._id.toString(),
      )
      if (!stats) continue

      if (graceHours > 0 && subscription?.lastEnabledAt >= graceSince) {
        continue
      }

      if (subscription?.lastDeliverySuccessAt >= twentyFourHoursAgo) {
        continue
      }

      const { failureCount, successCount, totalAttempts, failureRatePercent } = stats
      const noteText = `Auto-disabled: ${failureCount} failed and ${successCount} succeeded (${totalAttempts} total) in the last ${lookbackDays} days — failure rate ${failureRatePercent}%. Re-enable in dashboard when your endpoint is ready.`
      const noteEntry = { at: new Date(), text: noteText }

      const result = await this.webhookSubscriptionModel.updateOne(
        { _id: subscription._id, isActive: true, deletedAt: null },
        {
          $set: { isActive: false },
          $push: { notes: noteEntry },
        },
      )

      if (result.modifiedCount === 0) {
        continue
      }
      this.tellZapierHookEnded(subscription)

      const user = await this.usersService.findOne({
        _id: subscription.user,
      })

      disabledInThisRun.push({
        subscriptionId: subscription._id.toString(),
        deliveryUrl: subscription.deliveryUrl ?? '',
        failureCount,
        successCount,
        totalAttempts,
        failureRatePercent,
        lookbackDays,
        userName: user?.name ?? '—',
        userEmail: user?.email ?? '—',
      })

      if (!user?.email) {
        console.log(
          `Webhook subscription ${subscription._id} auto-disabled but no user/email to notify`,
        )
        continue
      }
      if (skipReason(user, false)) {
        console.log(
          `Webhook subscription ${subscription._id} auto-disabled, owner is banned or pending deletion`,
        )
        continue
      }

      const isZapier = isZapierWebhook(subscription)
      try {
        await this.mailService.sendEmailFromTemplate({
          to: user.email,
          subject: 'Your webhook was paused: textbee',
          template: 'webhook-subscription-disabled',
          context: {
            name: firstName(user.name),
            title: 'Your webhook was paused',
            preheader: isZapier
              ? 'Repeated delivery failures, so we turned it off. Check the Zap in Zapier.'
              : 'Repeated delivery failures, so we turned it off. Re-enable it when the endpoint is fixed.',
            subscriptionName: subscription.name ?? '',
            deliveryHost: deliveryHost(subscription.deliveryUrl),
            isN8nTest: isN8nTestUrl(subscription.deliveryUrl),
            isOwnApi: isOwnApiUrl(subscription.deliveryUrl),
            isZapier,
            failureCount,
            successCount,
            totalAttempts,
            failureRatePercent,
            lookbackDays,
            ctaUrl: isZapier
              ? ZAPIER_ZAPS_URL
              : `${ctaUrlBase}/dashboard/webhooks`,
            ctaLabel: isZapier ? 'Open your Zaps' : 'Re-enable in dashboard',
          },
        }, {
          userId: user._id,
          category: 'webhook',
          meta: { webhookSubscriptionId: subscription._id },
          redactContextKeys: ['deliveryHost'],
        })
      } catch (e) {
        console.log(
          `Failed to send webhook-disabled email to ${user.email}:`,
          e,
        )
      }
    }

    const adminEmail = process.env.ADMIN_EMAIL
    if (disabledInThisRun.length > 0 && adminEmail) {
      const runAt = now.toISOString()
      try {
        await this.mailService.sendEmailFromTemplate({
          to: adminEmail,
          subject: `Webhook auto-disable: ${disabledInThisRun.length} subscription(s), ${runAt.slice(0, 10)}`,
          template: 'webhook-auto-disable-admin-summary',
          context: {
            title: 'Webhook auto-disable summary',
            runAt,
            count: disabledInThisRun.length,
            rows: disabledInThisRun.map((d) => ({
              id: d.subscriptionId,
              deliveryHost: deliveryHost(d.deliveryUrl),
              failed: d.failureCount,
              total: d.totalAttempts,
              failureRate: d.failureRatePercent,
            })),
          },
        }, {
          category: 'webhook',
          meta: {
            webhookSubscriptionIds: disabledInThisRun.map((d) => d.subscriptionId),
          },
        })
      } catch (e) {
        console.log(`Failed to send webhook auto-disable admin summary to ${adminEmail}:`, e)
      }
    }
  }
}
