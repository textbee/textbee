import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import {
  BillingService,
  PAID_MONTHLY_LIMIT_MULTIPLIER,
  PAYMENT_ISSUE_STATUSES,
} from '../billing/billing.service'
import {
  CheckoutPromotionService,
  planPromotion,
} from '../billing/checkout-promotion.service'
import { Plan, PlanDocument } from '../billing/schemas/plan.schema'
import {
  Subscription,
  SubscriptionDocument,
} from '../billing/schemas/subscription.schema'
import { IN_APP_ALERT_DEFAULTS } from '../device-alerts/channels/in-app.channel'
import { resolveDeviceAlertSettings } from '../device-alerts/rules/device-alert-settings'
import {
  DEVICE_ALERT_SETTINGS_KEY,
  DeviceAlertSetting,
  DeviceAlertSettingDocument,
} from '../device-alerts/schemas/device-alert-settings.schema'
import { appKind } from '../gateway/device-move'
import { Device, DeviceDocument } from '../gateway/schemas/device.schema'
import { SMS, SMSDocument } from '../gateway/schemas/sms.schema'
import { loadSmsPermissionStatus } from '../gateway/sms-permission-status'
import { User, UserDocument } from '../users/schemas/user.schema'
import { SelectionInput } from './rules/notification-ranker'
import {
  appVersionLabel,
  deletionIn,
  deviceName,
  deviceNames,
  offlineDevices,
  outdatedDevices,
  promotionTexts,
  PromotionTexts,
} from './rules/notice-values'
import { planUsage } from './rules/plan-usage'
import { cleanText, TextValues } from './rules/text-values'
import { EvaluationContext, UNKNOWN_FACT } from './rules/types'
import { allowancePercent } from './rules/usage-window'
import { NotificationSettings } from './schemas/notification-settings.schema'

// The resolver half of the attribute registry and of the live text values.
//
// Some groups cost a query, and each is loaded only when some active record
// actually asks for it. Most campaigns target plan and tenure, which are already
// on the user document the auth guard loaded, so the common feed adds no reads
// at all.

// A slow promotion lookup must not hold up the feed.
const PROMOTION_WAIT_MS = 300

const MAX_EMAIL_LENGTH = 320

const DAY_MS = 24 * 60 * 60 * 1000

const daysSince = (value: Date | null | undefined, now: Date): number | undefined =>
  value ? Math.floor((now.getTime() - new Date(value).getTime()) / DAY_MS) : undefined

const daysUntil = (value: Date | null | undefined, now: Date): number | undefined =>
  value ? Math.floor((new Date(value).getTime() - now.getTime()) / DAY_MS) : undefined

const groupOf = (key: string): string => key.split('.')[0]

type AppVersionSettings = Pick<
  NotificationSettings,
  'latestAppVersionCode' | 'latestAppVersionName'
>

export interface BuildContextInput {
  user: UserDocument
  settings: AppVersionSettings
  now: Date
  /** Attribute keys mentioned by the candidates being evaluated. */
  referenced: Iterable<string>
  /** Names of the live values in their texts and links. */
  values?: Iterable<string>
}

export interface AccountFacts
  extends Pick<SelectionInput, 'checkoutIntervals' | 'failedValues'> {
  context: EvaluationContext
  values: TextValues
  /** Names of the lookups that failed. Their facts are UNKNOWN_FACT. */
  failed: string[]
}

type UsageSummary = Awaited<ReturnType<BillingService['usageSummary']>>

@Injectable()
export class NotificationContextLoader {
  private readonly logger = new Logger(NotificationContextLoader.name)

  constructor(
    @InjectModel(Subscription.name)
    private readonly subscriptionModel: Model<SubscriptionDocument>,
    @InjectModel(Plan.name) private readonly planModel: Model<PlanDocument>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(SMS.name) private readonly smsModel: Model<SMSDocument>,
    @InjectModel(Device.name)
    private readonly deviceModel: Model<DeviceDocument>,
    private readonly billingService: BillingService,
    private readonly checkoutPromotion: CheckoutPromotionService,
    @InjectModel(DeviceAlertSetting.name)
    private readonly deviceAlertSettingModel: Model<DeviceAlertSettingDocument>,
  ) {}

  async build(input: BuildContextInput): Promise<AccountFacts> {
    const { user, settings, now } = input
    const referenced = new Set(input.referenced)
    const names = new Set(input.values ?? [])
    const groups = new Set([...referenced, ...names].map(groupOf))

    const isUsage = (key: string) =>
      groupOf(key) === 'usage' || key === 'subscription.paymentHold'
    const needsUsage = [...referenced, ...names].some(isUsage)
    const needsPromotion = groups.has('promo')
    const needsSubscription =
      groups.has('subscription') || needsUsage || needsPromotion
    const needsSending = groups.has('sending') || names.has('device.onName')
    const needsDevices =
      groups.has('devices') || referenced.has('stats.hasOutdatedApp')
    const isOffline = (key: string) => key.startsWith('devices.offline')
    const needsOffline = [...referenced, ...names].some(isOffline)

    // Each lookup fails alone: the notifications that need its facts do not
    // show, and all others do.
    const failed: string[] = []
    const unknown: EvaluationContext = {}
    const failedValues: string[] = []
    const lookup = async <T>(
      name: string,
      load: () => Promise<T>,
      serves: (key: string) => boolean,
    ): Promise<T | undefined> => {
      try {
        return await load()
      } catch (error) {
        failed.push(name)
        for (const key of referenced) {
          if (serves(key)) unknown[key] = UNKNOWN_FACT
        }
        failedValues.push(...[...names].filter(serves))
        this.logger.error(
          `Notification lookup ${name} failed for ${user._id}: ${error?.message ?? error}`,
        )
        return undefined
      }
    }

    const billing = async () => {
      const found = await lookup(
        'subscription',
        () => this.subscription(user),
        (key) =>
          ['subscription', 'promo'].includes(groupOf(key)) || isUsage(key),
      )
      if (!found) return {}
      const [usage, promotion] = await Promise.all([
        needsUsage && found.plan
          ? lookup(
              'usage',
              () =>
                this.billingService.usageSummary(
                  user,
                  found.subscription,
                  found.plan,
                  now,
                ),
              isUsage,
            )
          : undefined,
        needsPromotion
          ? lookup(
              'promotion',
              () => this.promotion(found),
              (key) => groupOf(key) === 'promo',
            )
          : undefined,
      ])
      return { found, usage, promotion }
    }

    const [
      waived,
      sending,
      devices,
      { found, usage, promotion },
      offlineShown,
    ] = await Promise.all([
      referenced.has('user.verificationWaived')
        ? lookup(
            'verification',
            () => this.verificationWaived(user._id),
            (key) => key === 'user.verificationWaived',
          )
        : undefined,
      needsSending
        ? lookup(
            'sending',
            () => this.smsPermission(user._id, now),
            (key) => groupOf(key) === 'sending',
          )
        : undefined,
      needsDevices
        ? lookup(
            'devices',
            () => this.devices(user._id),
            (key) =>
              key === 'stats.hasOutdatedApp' || groupOf(key) === 'devices',
          )
        : undefined,
      needsSubscription
        ? billing()
        : ({} as Awaited<ReturnType<typeof billing>>),
      // Its own lookup: a failure makes only the offline facts unknown
      needsOffline
        ? lookup('deviceAlerts', () => this.offlineNoticeShown(), isOffline)
        : undefined,
    ])

    const context: EvaluationContext = {
      ...this.userContext(user, now),
      ...this.clientContext(user, now),
      ...this.onboardingContext(user),
      ...this.milestonesContext(user, now),
      ...this.statsContext(user),
      ...(found && this.subscriptionContext(found, now)),
      ...(usage && this.usageContext(found, usage)),
    }
    if (waived !== undefined) context['user.verificationWaived'] = waived
    const outdated = devices
      ? outdatedDevices(
          // While a newer app is set, the original app has nothing to update to
          devices.filter((device) => appKind(device.appPackage) !== 'old'),
          settings.latestAppVersionCode,
        )
      : undefined
    const offline =
      devices && offlineShown !== undefined
        ? offlineShown
          ? offlineDevices(devices)
          : []
        : undefined
    if (outdated) context['stats.hasOutdatedApp'] = outdated.length > 0
    if (offline) context['devices.offlineCount'] = offline.length
    if (needsPromotion) context['promo.proActive'] = Boolean(promotion)
    if (needsSending) {
      context['sending.needsSmsPermission'] =
        sending?.needsSmsPermission ?? undefined
      context['sending.hoursSinceLastPermissionFailure'] =
        sending?.hoursSinceFailure ?? undefined
      context['sending.permissionSource'] = sending?.source ?? 'failure'
    }

    Object.assign(context, unknown)

    const deviceOnName = cleanText(sending?.deviceName)

    return {
      context,
      failed,
      failedValues,
      values: {
        ...this.accountValues(user, settings, now),
        ...this.usageValues(usage),
        ...this.promotionValues(promotion),
        'device.onName': deviceOnName ? ` on ${deviceOnName}` : '',
        'devices.outdatedNames': outdated?.length
          ? deviceNames(outdated)
          : undefined,
        'devices.outdatedVerb': outdated?.length
          ? outdated.length > 1
            ? 'are'
            : 'is'
          : undefined,
        'devices.offlineName': offline?.length
          ? deviceName(offline[0])
          : undefined,
        'devices.offlineSince': offline?.length
          ? new Date(offline[0].offlineAlert.since).toISOString()
          : undefined,
      },
      checkoutIntervals: promotion ? { pro: promotion.interval } : undefined,
    }
  }

  private accountValues(
    user: UserDocument,
    settings: AppVersionSettings,
    now: Date,
  ): TextValues {
    return {
      'user.id': String(user._id),
      'user.name': cleanText(user.name),
      'user.email': cleanText(user.email, MAX_EMAIL_LENGTH),
      'app.latestVersion': appVersionLabel(
        settings.latestAppVersionName,
        settings.latestAppVersionCode,
      ),
      'account.deletionIn': user.accountDeletionRequestedAt
        ? deletionIn(user.accountDeletionRequestedAt, now)
        : undefined,
    }
  }

  private usageValues(usage: UsageSummary | undefined): TextValues {
    if (!usage) return {}
    const { monthlyLimit, processedSmsLastMonth, monthlyResetAt } = usage
    return {
      'usage.used': processedSmsLastMonth,
      'usage.limit': monthlyLimit,
      'usage.percent': planUsage(monthlyLimit, processedSmsLastMonth)
        .shownPercent,
      'usage.resetAt': monthlyResetAt?.toISOString(),
    }
  }

  // Always a text, also after a failed lookup, so a notice with an optional
  // promotion line still shows.
  private promotionValues(promotion: PromotionTexts | undefined): TextValues {
    return {
      'promo.headline': promotion?.headline ?? '',
      'promo.detail': promotion?.detail ?? '',
      'promo.line': promotion?.line ?? '',
      'promo.button': promotion?.button ?? '',
    }
  }

  private userContext(user: UserDocument, now: Date): EvaluationContext {
    return {
      'user.id': String(user._id),
      // Old accounts have no createdAt. Billing reads the id in the same way.
      'user.accountAgeDays': daysSince(
        (user as any).createdAt ??
          new Types.ObjectId(String(user._id)).getTimestamp(),
        now,
      ),
      // A real boolean, not the raw date. Unverified accounts have no date at
      // all rather than a null one, which is exactly why the original
      // verification gate never fired for anybody.
      'user.emailVerified': Boolean(user.emailVerifiedAt),
      'user.country': user.signupCountry ?? undefined,
      'user.accessCountries': user.access?.countries ?? [],
      'user.signupSource': user.signupSource ?? undefined,
      'user.signupDevice': user.signupDevice ?? undefined,
      'user.marketingOptIn': Boolean(user.marketingOptIn),
      'user.daysSinceLastLogin': daysSince(user.lastLoginAt, now),
      'user.deletionRequested': Boolean(user.accountDeletionRequestedAt),
      'user.role': user.role ?? undefined,
      'user.isBanned': Boolean(user.isBanned),
    }
  }

  private clientContext(user: UserDocument, now: Date): EvaluationContext {
    // client.last only fills in over time, so a recent account may have nothing
    // but its signup client.
    const client = user.client?.last ?? user.client?.signup
    return {
      'client.os': client?.os ?? undefined,
      'client.browser': client?.browser ?? undefined,
      'client.device': client?.device ?? undefined,
      'client.daysSinceLastSeen': daysSince(user.client?.last?.at, now),
    }
  }

  private onboardingContext(user: UserDocument): EvaluationContext {
    return {
      'onboarding.completed': Boolean(user.onboarding?.completedAt),
      'onboarding.currentStepId': user.onboarding?.currentStepId ?? undefined,
    }
  }

  private milestonesContext(user: UserDocument, now: Date): EvaluationContext {
    // These were added in September 2026, so an account older than that can
    // read as never having reached a step it in fact reached. Treat milestone
    // targeting as unreliable for such accounts rather than wrong.
    const milestones = user.milestones
    return {
      'milestones.hasDevice': Boolean(milestones?.firstDeviceAt),
      'milestones.hasApiKey': Boolean(milestones?.firstApiKeyAt),
      // Backed by the rollup as well as the milestone, so this one boolean is
      // trustworthy even for an account with no milestone date.
      // The rollup half only counts once it has been computed.
      'milestones.hasSentSms':
        Boolean(milestones?.firstSmsAt) ||
        (Boolean(user.rollup?.computedAt) &&
          (user.rollup?.totalSentSms ?? 0) > 0),
      'milestones.hasPaid': Boolean(milestones?.firstPaidAt),
      'milestones.daysSinceFirstSms': daysSince(milestones?.firstSmsAt, now),
    }
  }

  private statsContext(user: UserDocument): EvaluationContext {
    // Straight off the rollup. Deriving these here instead would mean scanning
    // every device document on every dashboard load.
    const rollup = user.rollup
    // Nothing here is trusted until the rollup has actually been computed.
    // Without this gate an account nobody has measured reads as owning zero
    // devices, which is a targetable fact rather than an absence, and campaigns
    // aimed at "no devices yet" would go to the whole unmeasured population.
    const measured = Boolean(rollup?.computedAt)

    return {
      'stats.deviceCount': measured ? rollup.deviceCount : undefined,
      'stats.apiKeyCount': measured ? rollup.apiKeyCount : undefined,
      'stats.totalSentSms': measured ? rollup.totalSentSms : undefined,
    }
  }

  // Read live, so a notice goes away as soon as the phone is updated or back.
  private async devices(userId: Types.ObjectId): Promise<any[]> {
    return this.deviceModel
      .find({ user: userId })
      .select(
        'name brand model enabled appPackage appVersionCode appVersionInfo.versionCode offlineAlert',
      )
      .lean()
  }

  // Alerts off, or off for the dashboard: alerts already open show no notice
  private async offlineNoticeShown(): Promise<boolean> {
    const doc = await this.deviceAlertSettingModel
      .findOne({ key: DEVICE_ALERT_SETTINGS_KEY })
      .lean()
    const settings = resolveDeviceAlertSettings(doc, {
      inApp: IN_APP_ALERT_DEFAULTS,
    })
    return settings.enabled && settings.channels.inApp.enabled
  }

  private async subscription(user: UserDocument) {
    const subscription = await this.subscriptionModel
      .findOne({ user: user._id, isActive: true })
      .populate('plan')
      .lean()

    // An account with no subscription row is on free and active, which is how
    // the rest of the app already treats it.
    const plan: any = subscription?.plan
      ? subscription.plan
      : await this.planModel.findOne({ name: 'free' }).lean()
    return { subscription, plan }
  }

  private subscriptionContext(
    { subscription, plan }: Awaited<ReturnType<typeof this.subscription>>,
    now: Date,
  ): EvaluationContext {
    const planName: string | undefined = plan?.name
    return {
      'subscription.planName': planName ?? undefined,
      'subscription.isPaid': Boolean(
        planName && planName !== 'free' && (plan?.monthlyPrice ?? 0) > 0,
      ),
      'subscription.status': subscription?.status ?? 'active',
      'subscription.cancelAtPeriodEnd': Boolean(subscription?.cancelAtPeriodEnd),
      'subscription.daysUntilPeriodEnd': daysUntil(
        subscription?.currentPeriodEnd,
        now,
      ),
      'subscription.hasPaymentIssue':
        planName !== 'free' &&
        PAYMENT_ISSUE_STATUSES.includes(subscription?.status),
      'subscription.hasAmount': (subscription?.amount ?? 0) > 0,
    }
  }

  private usageContext(
    { plan }: Awaited<ReturnType<typeof this.subscription>>,
    usage: UsageSummary,
  ): EvaluationContext {
    const { monthlyLimit, processedSmsLastMonth, paymentHold } = usage
    const { planPercent, limitReached } = planUsage(
      monthlyLimit,
      processedSmsLastMonth,
    )
    // The same ceiling as the send check: a paid plan may run a little past its
    // limit, except during a payment hold.
    const monthlyAllowance =
      plan.name !== 'free' && !paymentHold && monthlyLimit > 0
        ? Math.floor(monthlyLimit * PAID_MONTHLY_LIMIT_MULTIPLIER)
        : monthlyLimit

    return {
      'subscription.paymentHold': paymentHold,
      'usage.dailyCount': usage.processedSmsToday,
      'usage.monthlyCount': processedSmsLastMonth,
      'usage.dailyPercent': allowancePercent(
        usage.processedSmsToday,
        usage.dailyLimit,
      ),
      'usage.monthlyPercent': allowancePercent(
        processedSmsLastMonth,
        monthlyAllowance,
      ),
      'usage.planPercent': planPercent,
      'usage.limitReached': limitReached,
    }
  }

  // Only a new checkout from the free plan is sure to get the promotion, so any
  // subscription with a status counts as not eligible.
  private async promotion({
    subscription,
    plan,
  }: Awaited<ReturnType<typeof this.subscription>>): Promise<
    PromotionTexts | undefined
  > {
    if (subscription?.status || (plan?.name && plan.name !== 'free')) {
      return undefined
    }
    const [live, pro] = await Promise.all([
      this.checkoutPromotion.getLivePromotionWithin(PROMOTION_WAIT_MS),
      this.planModel.findOne({ name: 'pro', isActive: true }).lean(),
    ])
    if (!live || !pro) return undefined
    return (
      promotionTexts({ ...pro, promotion: planPromotion(pro, live) }) ??
      undefined
    )
  }

  // Same options as GatewayService.getSmsPermissionStatus, so the engine and
  // the legacy banner agree for the same account.
  private smsPermission(userId: Types.ObjectId, now: Date) {
    return loadSmsPermissionStatus(
      this.smsModel,
      this.deviceModel,
      userId,
      now,
      { includeHeartbeat: true },
    )
  }

  private async verificationWaived(userId: Types.ObjectId): Promise<boolean> {
    // select:false, so it needs asking for explicitly. This is the field the
    // dashboard can never see, which is why the old banner ignored it.
    const record = await this.userModel
      .findById(userId)
      .select('+emailVerificationWaivedAt')
      .lean()
    return Boolean((record as any)?.emailVerificationWaivedAt)
  }
}
