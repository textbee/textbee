import { Module, forwardRef } from '@nestjs/common'
import { BillingController } from './billing.controller'
import { BillingService } from './billing.service'
import { PlanSchema } from './schemas/plan.schema'
import { SubscriptionSchema } from './schemas/subscription.schema'
import { Plan } from './schemas/plan.schema'
import { Subscription } from './schemas/subscription.schema'
import { MongooseModule } from '@nestjs/mongoose'
import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import { GatewayModule } from '../gateway/gateway.module'
import { MailModule } from '../mail/mail.module'
import { PolarWebhookPayload, PolarWebhookPayloadSchema } from './schemas/polar-webhook-payload.schema'
import { Device, DeviceSchema } from '../gateway/schemas/device.schema'
import { CheckoutSession, CheckoutSessionSchema } from './schemas/checkout-session.schema'
import { CheckoutAttempt, CheckoutAttemptSchema } from './schemas/checkout-attempt.schema'
import { BillingNotification, BillingNotificationSchema } from './schemas/billing-notification.schema'
import { BillingNotificationsService } from './billing-notifications.service'
import { SMS, SMSSchema } from '../gateway/schemas/sms.schema'
import { SentEmail, SentEmailSchema } from '../mail/schemas/sent-email.schema'
import { BullModule } from '@nestjs/bull'
import { BillingNotificationsProcessor } from './queue/billing-notifications.processor'
import { BillingSetting, BillingSettingSchema } from './schemas/billing-setting.schema'
import {
  NotificationSettings,
  NotificationSettingsSchema,
} from '../notifications/schemas/notification-settings.schema'
import { CheckoutPromotionService } from './checkout-promotion.service'
import { BillingUsageService } from './billing-usage.service'
import {
  WebhookSubscription,
  WebhookSubscriptionSchema,
} from '../webhook/schemas/webhook-subscription.schema'
import {
  MessageTemplate,
  MessageTemplateSchema,
} from '../gateway/templates/message-template.schema'

@Module({
  imports: [
    BullModule.registerQueue({
      name: 'billing-notifications',
      defaultJobOptions: {
        attempts: 2,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: { age: 24 * 3600 }, // 24 hours
        removeOnFail: { age: 72 * 3600 }, // 72 hours
      },
    }),
    MongooseModule.forFeature([
      { name: Plan.name, schema: PlanSchema },
      { name: Subscription.name, schema: SubscriptionSchema },
      { name: PolarWebhookPayload.name, schema: PolarWebhookPayloadSchema },
      { name: Device.name, schema: DeviceSchema },
      { name: CheckoutSession.name, schema: CheckoutSessionSchema },
      { name: CheckoutAttempt.name, schema: CheckoutAttemptSchema },
      { name: BillingNotification.name, schema: BillingNotificationSchema },
      { name: SMS.name, schema: SMSSchema },
      { name: SentEmail.name, schema: SentEmailSchema },
      { name: BillingSetting.name, schema: BillingSettingSchema },
      { name: WebhookSubscription.name, schema: WebhookSubscriptionSchema },
      { name: MessageTemplate.name, schema: MessageTemplateSchema },
      // Read to store the notice group of a checkout.
      { name: NotificationSettings.name, schema: NotificationSettingsSchema },
    ]),
    forwardRef(() => AuthModule),
    forwardRef(() => UsersModule),
    forwardRef(() => GatewayModule),
    MailModule,
  ],
  controllers: [BillingController],
  providers: [
    BillingService,
    BillingNotificationsService,
    BillingNotificationsProcessor,
    CheckoutPromotionService,
    BillingUsageService,
  ],
  exports: [
    BillingService,
    BillingNotificationsService,
    CheckoutPromotionService,
  ],
})
export class BillingModule {}
