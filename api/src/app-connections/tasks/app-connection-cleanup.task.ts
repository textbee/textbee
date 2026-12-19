import { Injectable, Logger } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { AppConnectionsService } from '../app-connections.service'

// Revokes app connection keys that no app used for APP_CONNECTION_IDLE_DAYS
// and whose app has no live webhook, and keys whose connect request never
// stored them as collected. The app asks the user to connect again on its next
// use. No email.
@Injectable()
export class AppConnectionCleanupTask {
  private readonly logger = new Logger(AppConnectionCleanupTask.name)

  constructor(private readonly appConnections: AppConnectionsService) {}

  // 04:35, after the 04:20 rollup repair and before the 04:50 notification check
  @Cron('0 35 4 * * *')
  async revokeIdleKeys() {
    try {
      const idle = await this.appConnections.revokeIdleKeys()
      const orphaned = await this.appConnections.revokeOrphanKeys()
      this.logger.log(
        `Revoked ${idle} idle and ${orphaned} orphaned app connection keys`,
      )
    } catch (error) {
      // A failed run must not take the process down; the next run repeats it
      this.logger.error(
        `App connection clean-up failed: ${error?.message ?? error}`,
      )
    }
  }
}
