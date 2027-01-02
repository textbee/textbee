import { Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { AuthModule } from '../auth/auth.module'
import { LoginSessionGuard } from '../auth/guards/login-session.guard'
import { ServiceSecretGuard } from '../auth/guards/service-secret.guard'
import { ApiKey, ApiKeySchema } from '../auth/schemas/api-key.schema'
import { Device, DeviceSchema } from '../gateway/schemas/device.schema'
import { MailModule } from '../mail/mail.module'
import { UsersModule } from '../users/users.module'
import {
  WebhookSubscription,
  WebhookSubscriptionSchema,
} from '../webhook/schemas/webhook-subscription.schema'
import { AppConnectionsController } from './app-connections.controller'
import { AppConnectionsService } from './app-connections.service'
import {
  AppConnection,
  AppConnectionSchema,
} from './schemas/app-connection.schema'
import { AppConnectionCleanupTask } from './tasks/app-connection-cleanup.task'

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: AppConnection.name, schema: AppConnectionSchema },
      { name: Device.name, schema: DeviceSchema },
      { name: ApiKey.name, schema: ApiKeySchema },
      { name: WebhookSubscription.name, schema: WebhookSubscriptionSchema },
    ]),
    AuthModule,
    UsersModule,
    MailModule,
  ],
  controllers: [AppConnectionsController],
  providers: [
    AppConnectionsService,
    AppConnectionCleanupTask,
    LoginSessionGuard,
    ServiceSecretGuard,
  ],
})
export class AppConnectionsModule {}
