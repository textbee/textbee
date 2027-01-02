import { Process, Processor } from '@nestjs/bull'
import { Logger } from '@nestjs/common'
import { Job } from 'bull'
import { Types } from 'mongoose'
import {
  CONVERSATION_REPAIR_QUEUE,
  ConversationsService,
  DeviceRepairJob,
  REMOVE_DEVICE_JOB,
} from '../conversations.service'

// Repairs the conversations of a deleted device one batch per job. A job
// queues the next batch until no row lists the device, so a restart
// resumes where the stored jobs stand.
@Processor(CONVERSATION_REPAIR_QUEUE)
export class ConversationRepairProcessor {
  private readonly logger = new Logger(ConversationRepairProcessor.name)

  constructor(private readonly conversations: ConversationsService) {}

  @Process({ name: REMOVE_DEVICE_JOB, concurrency: 1 })
  async removeDevice(job: Job<DeviceRepairJob>): Promise<void> {
    const { userId, deviceId, step } = job.data
    try {
      const { more, kept } = await this.conversations.repairDeviceBatch(
        new Types.ObjectId(userId),
        new Types.ObjectId(deviceId),
        job.data.kept ?? [],
      )
      if (more) {
        await this.conversations.enqueueDeviceRepair(
          { userId, deviceId, kept },
          step + 1,
        )
      }
      await this.conversations.recordRepairStep(
        new Types.ObjectId(deviceId),
        more ? step + 1 : null,
      )
    } catch (error) {
      this.logger.error(
        `conversation repair of device ${deviceId} failed at batch ${step}`,
        error instanceof Error ? error.stack : String(error),
      )
      // Bull tries the job again
      throw error
    }
  }
}
