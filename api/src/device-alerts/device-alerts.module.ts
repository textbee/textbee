import { forwardRef, Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { Device, DeviceSchema } from '../gateway/schemas/device.schema'
import { User, UserSchema } from '../users/schemas/user.schema'
import {
  Subscription,
  SubscriptionSchema,
} from '../billing/schemas/subscription.schema'
import { Plan, PlanSchema } from '../billing/schemas/plan.schema'
import { MailModule } from '../mail/mail.module'
import { WebhookModule } from '../webhook/webhook.module'
import {
  DeviceAlertSetting,
  DeviceAlertSettingSchema,
} from './schemas/device-alert-settings.schema'
import {
  DeviceAlertLog,
  DeviceAlertLogSchema,
} from './schemas/device-alert-log.schema'
import { DeviceAlertsService } from './device-alerts.service'
import { DeviceOfflineCheckTask } from './tasks/device-offline-check.task'
import { DEVICE_ALERT_CHANNELS } from './channels/device-alert-channel'
import { EmailAlertChannel } from './channels/email.channel'
import { InAppAlertChannel } from './channels/in-app.channel'
import { WebhookAlertChannel } from './channels/webhook.channel'

// Add a channel here and give it a switch in textbee-admin.
const CHANNELS = [EmailAlertChannel, InAppAlertChannel, WebhookAlertChannel]

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Device.name, schema: DeviceSchema },
      { name: User.name, schema: UserSchema },
      { name: Subscription.name, schema: SubscriptionSchema },
      { name: Plan.name, schema: PlanSchema },
      { name: DeviceAlertSetting.name, schema: DeviceAlertSettingSchema },
      { name: DeviceAlertLog.name, schema: DeviceAlertLogSchema },
    ]),
    MailModule,
    forwardRef(() => WebhookModule),
  ],
  providers: [
    ...CHANNELS,
    {
      provide: DEVICE_ALERT_CHANNELS,
      useFactory: (...channels) => channels,
      inject: CHANNELS,
    },
    DeviceAlertsService,
    DeviceOfflineCheckTask,
  ],
  exports: [DeviceAlertsService],
})
export class DeviceAlertsModule {}
