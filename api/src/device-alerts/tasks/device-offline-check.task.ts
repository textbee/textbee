import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { Cron } from '@nestjs/schedule'
import { randomUUID } from 'crypto'
import { Redis } from 'ioredis'
import { MonitoredJob, pingJob } from '../../common/job-monitor'
import { DeviceAlertsService } from '../device-alerts.service'

const LOCK_KEY = 'lock:device-offline-check'
// Shorter than the 5 minute period, so a crashed run does not skip the next one
const LOCK_TTL_MS = 4 * 60 * 1000
// Deletes the lock only while it still holds this run's token.
const RELEASE =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end"

// Every 5 minutes: alerts for devices that went offline. One run at a time
// across processes.
@Injectable()
export class DeviceOfflineCheckTask implements OnModuleDestroy {
  private readonly logger = new Logger(DeviceOfflineCheckTask.name)
  private redis?: Redis

  constructor(private readonly deviceAlerts: DeviceAlertsService) {}

  /** Same Redis the queues use, connected on first use. */
  protected redisClient(): Redis | null {
    if (!process.env.REDIS_URL) return null
    // RESP2 works on any Redis version; ioredis 6 defaults to RESP3 (Redis 6+)
    this.redis ??= new Redis(process.env.REDIS_URL, {
      maxRetriesPerRequest: 1,
      protocol: 2,
    })
    return this.redis
  }

  async onModuleDestroy() {
    await this.redis?.quit().catch(() => undefined)
  }

  @Cron('*/5 * * * *')
  async run() {
    const redis = this.redisClient()
    const token = randomUUID()
    try {
      const acquired = redis
        ? await redis.set(LOCK_KEY, token, 'PX', LOCK_TTL_MS, 'NX')
        : null
      if (acquired !== 'OK') {
        this.logger.log('Device offline check skipped: lock not acquired')
        return
      }
    } catch (e) {
      this.logger.error(`Device offline check lock failed: ${e?.message ?? e}`)
      return
    }

    try {
      const summary = await this.deviceAlerts.checkOffline(new Date())
      if (summary.started) {
        this.logger.log(
          'Device offline check: alerts start now (first run or first after a gap, alertsSince set)',
        )
      }
      if (summary.candidates) {
        const skipped = Object.entries(summary.skipped)
          .map(([reason, count]) => `${reason}=${count}`)
          .join(' ')
        this.logger.log(
          `Device offline check: ${summary.candidates} candidate(s), ${summary.alerted} alerted, ${summary.waiting} waiting, ${summary.raced} raced, ${summary.failed} failed, skipped ${skipped || 'none'}`,
        )
      }
      pingJob(MonitoredJob.deviceOfflineCheck)
    } catch (e) {
      this.logger.error(`Device offline check failed: ${e?.message ?? e}`)
    } finally {
      await redis.eval(RELEASE, 1, LOCK_KEY, token).catch(() => undefined)
    }
  }
}
