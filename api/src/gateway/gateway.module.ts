import { forwardRef, Module } from '@nestjs/common'
import { MongooseModule } from '@nestjs/mongoose'
import { Device, DeviceSchema } from './schemas/device.schema'
import { DeviceTombstone, DeviceTombstoneSchema } from './schemas/device-tombstone.schema'
import { GatewayController } from './gateway.controller'
import { GatewayService } from './gateway.service'
import { ConversationsController } from './conversations.controller'
import {
  CONVERSATION_REPAIR_QUEUE,
  ConversationsService,
} from './conversations.service'
import { ConversationRepairProcessor } from './queue/conversation-repair.processor'
import { ConversationRepairTask } from './tasks/conversation-repair.task'
import {
  ConversationRepair,
  ConversationRepairSchema,
} from './schemas/conversation-repair.schema'
import { Conversation, ConversationSchema } from './schemas/conversation.schema'
import { AuthModule } from '../auth/auth.module'
import { UsersModule } from '../users/users.module'
import { SMS, SMSSchema } from './schemas/sms.schema'
import { SMSBatch, SMSBatchSchema } from './schemas/sms-batch.schema'
import { SMSPartReport, SMSPartReportSchema } from './schemas/sms-part-report.schema'
import { WebhookModule } from '../webhook/webhook.module'
import { DeviceAlertsModule } from '../device-alerts/device-alerts.module'
import { BillingModule } from '../billing/billing.module'
import { BullModule } from '@nestjs/bull'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { RatingRequestService } from './rating-request'
import { SmsQueueService } from './queue/sms-queue.service'
import { SmsQueueProcessor } from './queue/sms-queue.processor'
import { SmsStatusUpdateTask } from './tasks/sms-status-update.task'
import { getNumber } from '../common/config-coerce'
import { HeartbeatCheckTask } from './tasks/heartbeat-check.task'
import { SmsBatchStatusService } from './sms-batch-status.service'
import { SEND_JOB_TIMEOUT_MS } from './queue/send-timeout'
import { AppConfig, AppConfigSchema } from './schemas/app-config.schema'
import {
  IdempotencyKey,
  IdempotencyKeySchema,
} from './schemas/idempotency-key.schema'
import { IdempotencyInterceptor } from './idempotency.interceptor'
import { appConfigProviderFactory } from './app-config.provider'
import {
  DeviceLink,
  DeviceLinkSchema,
} from '../device-links/schemas/device-link.schema'
import { BulkJob, BulkJobSchema } from './bulk-jobs/schemas/bulk-job.schema'
import {
  BulkJobRow,
  BulkJobRowSchema,
} from './bulk-jobs/schemas/bulk-job-row.schema'
import { BulkJobsController } from './bulk-jobs/bulk-jobs.controller'
import { BULK_JOBS_QUEUE, BulkJobsService } from './bulk-jobs/bulk-jobs.service'
import { BulkJobsProcessor } from './bulk-jobs/bulk-jobs.processor'
import { BulkJobsTask } from './bulk-jobs/bulk-jobs.task'
import { BulkWaveControl } from './bulk-jobs/bulk-wave-control'
import {
  MessageTemplate,
  MessageTemplateSchema,
} from './templates/message-template.schema'
import { MessageTemplatesController } from './templates/message-templates.controller'
import { MessageTemplatesService } from './templates/message-templates.service'

@Module({
  imports: [
    MongooseModule.forFeature([
      {
        name: Device.name,
        schema: DeviceSchema,
      },
      {
        name: DeviceTombstone.name,
        schema: DeviceTombstoneSchema,
      },
      {
        name: SMS.name,
        schema: SMSSchema,
      },
      {
        name: SMSBatch.name,
        schema: SMSBatchSchema,
      },
      {
        name: SMSPartReport.name,
        schema: SMSPartReportSchema,
      },
      {
        name: AppConfig.name,
        schema: AppConfigSchema,
      },
      // Read and updated when a phone sign-in completes
      { name: DeviceLink.name, schema: DeviceLinkSchema },
      { name: IdempotencyKey.name, schema: IdempotencyKeySchema },
      { name: BulkJob.name, schema: BulkJobSchema },
      { name: BulkJobRow.name, schema: BulkJobRowSchema },
      { name: Conversation.name, schema: ConversationSchema },
      { name: ConversationRepair.name, schema: ConversationRepairSchema },
      { name: MessageTemplate.name, schema: MessageTemplateSchema },
    ]),
    BullModule.registerQueue({ name: BULK_JOBS_QUEUE }),
    BullModule.registerQueueAsync({
      name: 'sms',
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: async (configService: ConfigService) => ({
        limiter: {
          max: getNumber(configService, 'SMS_QUEUE_LIMITER_MAX', 20),
          duration: getNumber(configService, 'SMS_QUEUE_LIMITER_DURATION_MS', 1000),
        },
        defaultJobOptions: {
          timeout: SEND_JOB_TIMEOUT_MS,
          removeOnComplete: { age: 24 * 3600 }, // 24 hours
          removeOnFail: { age: 72 * 3600 }, // 72 hours
        },
      }),
    }),
    BullModule.registerQueue({
      name: CONVERSATION_REPAIR_QUEUE,
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 10_000 },
        // A finished job id blocks a repeat repair of the same device
        removeOnComplete: { age: 24 * 3600 },
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    }),
    AuthModule,
    UsersModule,
    forwardRef(() => WebhookModule),
    forwardRef(() => BillingModule),
    forwardRef(() => DeviceAlertsModule),
    ConfigModule,
  ],
  controllers: [
    GatewayController,
    BulkJobsController,
    ConversationsController,
    MessageTemplatesController,
  ],
  providers: [
    GatewayService,
    ConversationsService,
    ConversationRepairProcessor,
    ConversationRepairTask,
    SmsQueueService,
    SmsQueueProcessor,
    SmsStatusUpdateTask,
    HeartbeatCheckTask,
    SmsBatchStatusService,
    appConfigProviderFactory,
    IdempotencyInterceptor,
    BulkJobsService,
    BulkJobsProcessor,
    BulkJobsTask,
    BulkWaveControl,
    MessageTemplatesService,
    RatingRequestService,
  ],
  exports: [
    MongooseModule,
    GatewayService,
    SmsQueueService,
    ConversationsService,
  ],
})
export class GatewayModule {}
