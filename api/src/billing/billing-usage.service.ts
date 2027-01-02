import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { BillingService } from './billing.service'
import { BillingUsageResponseDTO } from './billing.dto'
import { Device, DeviceDocument } from '../gateway/schemas/device.schema'
import {
  WebhookSubscription,
  WebhookSubscriptionDocument,
} from '../webhook/schemas/webhook-subscription.schema'
import {
  MessageTemplate,
  MessageTemplateDocument,
} from '../gateway/templates/message-template.schema'

type CurrentSubscription = Awaited<
  ReturnType<BillingService['getCurrentSubscription']>
>

const UNLIMITED = -1

const toIso = (value: unknown): string | null => {
  if (value == null) return null
  const date = new Date(value as any)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

const limitOf = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : UNLIMITED

const remainingOf = (limit: number, used: number): number =>
  limit === UNLIMITED ? UNLIMITED : Math.max(0, limit - used)

function intervalOf(value: unknown): 'monthly' | 'yearly' | null {
  if (value === 'month' || value === 'monthly') return 'monthly'
  if (value === 'year' || value === 'yearly') return 'yearly'
  return null
}

/**
 * The plan and usage as GET /billing/usage returns it. Every field is picked
 * by name: billing ids and other internal fields of the subscription record
 * never reach the response.
 */
export function presentUsage(
  current: CurrentSubscription,
  counts: { devices: number; webhooks: number; templates: number },
): BillingUsageResponseDTO {
  const record = current as Record<string, any>
  const usage = record.usage ?? {}
  const rawName: string = record.plan?.name ?? 'free'
  const isFree = rawName === 'free'
  const name = rawName.startsWith('custom') ? 'custom' : rawName

  const amount = record.amount
  const currency = record.currency
  const price =
    !isFree &&
    typeof amount === 'number' &&
    typeof currency === 'string' &&
    currency
      ? { amount, currency: currency.toLowerCase() }
      : null

  // A plan set to cancel ends at the period end instead of renewing. A plan
  // without a period end (granted by hand) may still carry an end date.
  const periodEnd = isFree ? null : toIso(record.currentPeriodEnd)
  const cancelling = record.cancelAtPeriodEnd === true
  const renewsAt = periodEnd && !cancelling ? periodEnd : null
  const endsAt = isFree
    ? null
    : cancelling
      ? (periodEnd ?? toIso(record.subscriptionEndDate))
      : periodEnd
        ? null
        : toIso(record.subscriptionEndDate)

  const dailyLimit = limitOf(usage.dailyLimit)
  const monthlyLimit = limitOf(usage.monthlyLimit)
  const usedToday = Number(usage.processedSmsToday) || 0
  const usedInPeriod = Number(usage.processedSmsLastMonth) || 0

  return {
    plan: {
      name,
      interval: isFree ? null : intervalOf(record.recurringInterval),
      price,
    },
    status: isFree ? 'active' : (record.status ?? 'active'),
    renewsAt,
    endsAt,
    paymentHold: usage.paymentHold === true,
    messages: {
      today: {
        used: usedToday,
        limit: dailyLimit,
        remaining: remainingOf(dailyLimit, usedToday),
      },
      period: {
        used: usedInPeriod,
        limit: monthlyLimit,
        remaining: remainingOf(monthlyLimit, usedInPeriod),
        startedAt: toIso(usage.monthlyPeriodStart),
        resetsAt: toIso(usage.monthlyResetAt),
      },
    },
    bulkSendLimit: limitOf(usage.bulkSendLimit),
    devices: { used: counts.devices, limit: limitOf(usage.deviceLimit) },
    webhooks: { used: counts.webhooks, limit: limitOf(usage.webhookLimit) },
    templates: { used: counts.templates, limit: limitOf(usage.templateLimit) },
  }
}

@Injectable()
export class BillingUsageService {
  constructor(
    private readonly billingService: BillingService,
    @InjectModel(Device.name) private deviceModel: Model<DeviceDocument>,
    @InjectModel(WebhookSubscription.name)
    private webhookSubscriptionModel: Model<WebhookSubscriptionDocument>,
    @InjectModel(MessageTemplate.name)
    private messageTemplateModel: Model<MessageTemplateDocument>,
  ) {}

  async getUsage(user: any): Promise<BillingUsageResponseDTO> {
    const [current, devices, webhooks, templates] = await Promise.all([
      this.billingService.getCurrentSubscription(user),
      // The device limit counts enabled devices only
      this.deviceModel.countDocuments({ user: user._id, enabled: true }),
      this.webhookSubscriptionModel.countDocuments({
        user: user._id,
        deletedAt: null,
      }),
      this.messageTemplateModel.countDocuments({ user: user._id }),
    ])
    return presentUsage(current, { devices, webhooks, templates })
  }
}
