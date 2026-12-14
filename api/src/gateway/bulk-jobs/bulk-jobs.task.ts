import { Injectable, Logger } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { BulkJobsService } from './bulk-jobs.service'

@Injectable()
export class BulkJobsTask {
  private readonly logger = new Logger(BulkJobsTask.name)

  constructor(private bulkJobs: BulkJobsService) {}

  // Jobs nobody looks at still end, so their rows expire on time
  @Cron(CronExpression.EVERY_5_MINUTES, { waitForCompletion: true })
  async settleFinishedJobs() {
    try {
      const completed = await this.bulkJobs.settleRunning()
      if (completed > 0)
        this.logger.log(`Marked ${completed} bulk jobs completed`)
      const recovered = await this.bulkJobs.recoverStalled()
      if (recovered > 0)
        this.logger.log(`Queued work again for ${recovered} stalled bulk jobs`)
    } catch (error) {
      this.logger.error('Error settling bulk jobs', error)
    }
  }
}
