import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Interval } from '@nestjs/schedule'
import { Model } from 'mongoose'
import {
  FilteredNotification,
  ServedNotification,
} from './rules/notification-ranker'
import { NodeTrace } from './rules/types'
import {
  NotificationDailyStats,
  NotificationDailyStatsDocument,
} from './schemas/notification-daily-stats.schema'

// Daily engine counters, kept in process and flushed on a timer, so the feed
// request path gains no database write. A hard crash loses at most one window.
// Every write is $inc or $addToSet, so concurrent instances still merge.

const FLUSH_MS = 60_000

const CAP_BLOCKED_SAMPLE_LIMIT = 200

const WARN_INTERVAL_MS = 60_000

export type FeedOutcome =
  'served' | 'engine_off' | 'global_off' | 'no_candidates' | 'zero_served'

const EVALUATED_OUTCOMES = new Set<FeedOutcome>(['served', 'zero_served'])

// 'served' has no counter of its own: it is feeds minus the others.
const OUTCOME_FIELD: Record<FeedOutcome, string | null> = {
  served: null,
  engine_off: 'feedsEngineOff',
  global_off: 'feedsGlobalOff',
  no_candidates: 'feedsNoCandidates',
  zero_served: 'feedsZeroServed',
}

export interface FeedMetricsInput {
  outcome: FeedOutcome
  latencyMs: number
  userId?: string
  served?: ServedNotification[]
  filtered?: FilteredNotification[]
  at?: Date
}

export interface EventMetricsInput {
  notificationId: string
  type: 'impression' | 'click' | 'dismiss'
  migrated?: boolean
  at?: Date
}

export interface CoverageMetricsInput {
  accounts: number
  rollupComputed: number
  milestoneFirstSms: number
  stateRows: number
  at?: Date
}

interface DayBucket {
  inc: Record<string, number>
  capSample: string[]
  capSampleSent: number
}

export const utcDay = (at: Date): string => at.toISOString().slice(0, 10)

const latencyBucket = (ms: number): string => {
  if (ms < 50) return 'lt50'
  if (ms < 150) return 'lt150'
  if (ms < 500) return 'lt500'
  if (ms < 1500) return 'lt1500'
  return 'gte1500'
}

/** Attribute keys hold dots, which an update path would read as nesting. */
const safeAttrKey = (attr: string): string => attr.split('.').join('_')

// Leaves only. A parent is unknown because a child was.
const collectUnknownAttrs = (
  trace: NodeTrace | undefined,
  into: Set<string>,
): void => {
  if (!trace) return
  if (trace.kind === 'leaf') {
    if (trace.result === 'unknown') into.add(trace.attr)
    return
  }
  if (trace.kind === 'not') {
    collectUnknownAttrs(trace.child, into)
    return
  }
  if (trace.kind === 'all' || trace.kind === 'any') {
    for (const child of trace.children) collectUnknownAttrs(child, into)
  }
}

// Something was capped while every served tile was an undismissable system one.
const isCapBlockedBySystem = (
  served: ServedNotification[],
  filtered: FilteredNotification[],
): boolean =>
  served.length > 0 &&
  filtered.some((entry) => entry.reason === 'capped') &&
  served.every(
    (entry) => entry.kind === 'system' && entry.dismissible === false,
  )

@Injectable()
export class NotificationMetricsService implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationMetricsService.name)

  private days: Record<string, DayBucket> = {}

  private lastWarnAt: Record<string, number> = {}

  constructor(
    @InjectModel(NotificationDailyStats.name)
    private readonly statsModel: Model<NotificationDailyStatsDocument>,
  ) {}

  private bucket(at: Date | undefined): DayBucket {
    const day = utcDay(at ?? new Date())
    if (!this.days[day]) {
      this.days[day] = { inc: {}, capSample: [], capSampleSent: 0 }
    }
    return this.days[day]
  }

  private add(bucket: DayBucket, path: string, by = 1): void {
    bucket.inc[path] = (bucket.inc[path] ?? 0) + by
  }

  // Counting must never fail a feed or a dismissal, so every public method
  // catches its own errors and warns at most once per minute per method.
  private warn(method: string, error: any): void {
    const now = Date.now()
    if (now - (this.lastWarnAt[method] ?? 0) < WARN_INTERVAL_MS) return
    this.lastWarnAt[method] = now
    this.logger.warn(
      `Notification metrics ${method} failed: ${error?.message ?? error}`,
    )
  }

  recordFeed(input: FeedMetricsInput): void {
    try {
      const bucket = this.bucket(input.at)
      const served = input.served ?? []
      const filtered = input.filtered ?? []

      this.add(bucket, 'feeds')
      const outcomeField = OUTCOME_FIELD[input.outcome]
      if (outcomeField) this.add(bucket, outcomeField)

      // Latency only for feeds where the engine evaluated candidates.
      if (EVALUATED_OUTCOMES.has(input.outcome)) {
        this.add(
          bucket,
          'latencyMsTotal',
          Math.max(0, Math.round(input.latencyMs)),
        )
        this.add(bucket, `latencyBuckets.${latencyBucket(input.latencyMs)}`)
      }

      for (const entry of served) {
        this.add(bucket, `servedById.${entry.id}`)
      }

      const unknown = new Set<string>()
      for (const entry of filtered) {
        this.add(bucket, `filteredByIdReason.${entry.id}:${entry.reason}`)
        this.add(bucket, `filteredByReason.${entry.reason}`)
        collectUnknownAttrs(entry.trace, unknown)
      }
      // Once per feed, not once per node.
      for (const attr of unknown) {
        this.add(bucket, `unknownAttrs.${safeAttrKey(attr)}`)
      }

      if (isCapBlockedBySystem(served, filtered)) {
        this.add(bucket, 'capBlockedBySystem')
        if (
          input.userId &&
          bucket.capSampleSent + bucket.capSample.length <
            CAP_BLOCKED_SAMPLE_LIMIT &&
          !bucket.capSample.includes(input.userId)
        ) {
          bucket.capSample.push(input.userId)
        }
      }
    } catch (error) {
      this.warn('recordFeed', error)
    }
  }

  recordFeedError(at?: Date): void {
    try {
      const bucket = this.bucket(at)
      this.add(bucket, 'feeds')
      this.add(bucket, 'feedsErrored')
    } catch (error) {
      this.warn('recordFeedError', error)
    }
  }

  recordCandidateCache(hit: boolean, at?: Date): void {
    try {
      const bucket = this.bucket(at)
      this.add(bucket, hit ? 'candidateCacheHits' : 'candidateCacheMisses')
    } catch (error) {
      this.warn('recordCandidateCache', error)
    }
  }

  recordEvent(input: EventMetricsInput): void {
    try {
      const bucket = this.bucket(input.at)
      const id = input.notificationId
      if (input.type === 'impression') {
        this.add(bucket, `impressionsById.${id}`)
      } else if (input.type === 'click') {
        this.add(bucket, `clicksById.${id}`)
      } else if (input.migrated) {
        this.add(bucket, `migratedDismissesById.${id}`)
      } else {
        this.add(bucket, `dismissesById.${id}`)
      }
    } catch (error) {
      this.warn('recordEvent', error)
    }
  }

  @Interval(FLUSH_MS)
  async flush(): Promise<void> {
    try {
      const today = utcDay(new Date())

      for (const [day, bucket] of Object.entries(this.days)) {
        const inc = bucket.inc
        const capSample = bucket.capSample
        bucket.inc = {}
        bucket.capSample = []
        bucket.capSampleSent += capSample.length

        const empty = !Object.keys(inc).length && !capSample.length
        // A past day's bucket is kept only until it has nothing left to send.
        if (empty && day !== today) {
          delete this.days[day]
          continue
        }
        if (empty) continue

        const update: Record<string, unknown> = { $setOnInsert: { day } }
        if (Object.keys(inc).length) update.$inc = inc
        if (capSample.length) {
          update.$addToSet = { capBlockedSample: { $each: capSample } }
        }

        try {
          await this.statsModel.updateOne({ day }, update, { upsert: true })
        } catch (error) {
          // A failed flush loses one window and must not affect requests.
          this.logger.error(
            `Notification metrics flush failed for ${day}: ${
              error?.message ?? error
            }`,
          )
        }
      }
    } catch (error) {
      this.warn('flush', error)
    }
  }

  async recordCoverage(input: CoverageMetricsInput): Promise<void> {
    try {
      const at = input.at ?? new Date()
      const day = utcDay(at)
      await this.statsModel.updateOne(
        { day },
        {
          $set: {
            coverage: {
              accounts: input.accounts,
              rollupComputed: input.rollupComputed,
              milestoneFirstSms: input.milestoneFirstSms,
              stateRows: input.stateRows,
              at,
            },
          },
          $setOnInsert: { day },
        },
        { upsert: true },
      )
    } catch (error) {
      this.warn('recordCoverage', error)
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.flush()
  }
}
