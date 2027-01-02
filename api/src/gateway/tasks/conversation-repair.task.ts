import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { Cron, CronExpression } from '@nestjs/schedule'
import { randomUUID } from 'crypto'
import { Redis } from 'ioredis'
import { ConversationsService } from '../conversations.service'

// A repair with no progress for this long is queued again
export const REPAIR_STALL_MS = 10 * 60 * 1000
const LOCK_KEY = 'lock:conversation-repair'
const LOCK_TTL_MS = 9 * 60 * 1000
// Deletes the lock only while it still holds this run's token.
const RELEASE =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end"

// Queues again the device repairs whose jobs were lost or failed, for
// example while Redis was down when the device was deleted.
@Injectable()
export class ConversationRepairTask implements OnModuleDestroy {
  private readonly logger = new Logger(ConversationRepairTask.name)
  private redis?: Redis

  constructor(private readonly conversations: ConversationsService) {}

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

  // One run at a time across processes
  @Cron(CronExpression.EVERY_10_MINUTES)
  async run() {
    const redis = this.redisClient()
    const token = randomUUID()
    try {
      const acquired = redis
        ? await redis.set(LOCK_KEY, token, 'PX', LOCK_TTL_MS, 'NX')
        : null
      if (acquired !== 'OK') return
    } catch (e) {
      this.logger.error(`Conversation repair lock failed: ${e?.message ?? e}`)
      return
    }

    try {
      const resumed = await this.conversations.resumeStalledRepairs(
        new Date(Date.now() - REPAIR_STALL_MS),
      )
      if (resumed)
        this.logger.log(`Queued ${resumed} stalled conversation repairs again`)
    } catch (e) {
      this.logger.error(`Conversation repair run failed: ${e?.message ?? e}`)
    } finally {
      await redis.eval(RELEASE, 1, LOCK_KEY, token).catch(() => undefined)
    }
  }
}
