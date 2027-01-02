import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Cron } from '@nestjs/schedule'
import { Model } from 'mongoose'
import { User, UserDocument } from '../../users/schemas/user.schema'
import { NotificationMetricsService } from '../notification-metrics.service'
import {
  NotificationState,
  NotificationStateDocument,
} from '../schemas/notification-state.schema'

// Daily counts of how many accounts have the data that audience rules read.
// An attribute with no data is "unknown" to the ranker, never false.
@Injectable()
export class NotificationHealthTask {
  private readonly logger = new Logger(NotificationHealthTask.name)

  constructor(
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(NotificationState.name)
    private readonly stateModel: Model<NotificationStateDocument>,
    private readonly metrics: NotificationMetricsService,
  ) {}

  // After the 04:20 rollup job, and clear of the 06:00 webhook sweep.
  @Cron('0 50 4 * * *')
  async recordCoverage() {
    const startedAt = Date.now()
    try {
      const [accounts, rollupComputed, milestoneFirstSms, stateRows] =
        await Promise.all([
          this.userModel.countDocuments({}),
          this.userModel.countDocuments({
            'rollup.computedAt': { $exists: true, $ne: null },
          }),
          this.userModel.countDocuments({
            'milestones.firstSmsAt': { $exists: true, $ne: null },
          }),
          this.stateModel.estimatedDocumentCount(),
        ])

      await this.metrics.recordCoverage({
        accounts,
        rollupComputed,
        milestoneFirstSms,
        stateRows,
      })

      this.logger.log(
        `Notification coverage: ${rollupComputed}/${accounts} rolled up, ` +
          `${milestoneFirstSms}/${accounts} have sent, ${stateRows} state rows ` +
          `in ${Date.now() - startedAt}ms`,
      )
    } catch (error) {
      // The next run repeats the whole job, so a failure is only logged.
      this.logger.error(
        `Notification coverage sweep failed: ${error?.message ?? error}`,
      )
    }
  }
}
