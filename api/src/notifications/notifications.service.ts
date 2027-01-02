import {
  BadRequestException,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { createHash } from 'crypto'
import { AnyBulkWriteOperation, Model, Types } from 'mongoose'
import { UserDocument } from '../users/schemas/user.schema'
import { NotificationContextLoader } from './context-loader'
import {
  ADDED_DEFAULT_NOTICES,
  DEFAULT_NOTICES,
  DEFAULT_NOTICES_VERSION,
} from './default-notices'
import {
  FeedOutcome,
  NotificationMetricsService,
} from './notification-metrics.service'
import {
  Candidate,
  noticeHistory,
  requiredFacts,
  selectNotifications,
  ServedNotification,
  UNKNOWN_HISTORY,
} from './rules/notification-ranker'
import { feedLimits } from './rules/page-limits'
import { accountGroup } from './rules/rollout'
import {
  DashboardNotification,
  DashboardNotificationDocument,
  MAX_SNOOZE_HOURS,
  NotificationAction,
} from './schemas/dashboard-notification.schema'
import {
  NotificationSettings,
  NotificationSettingsDocument,
} from './schemas/notification-settings.schema'
import {
  NotificationState,
  NotificationStateDocument,
} from './schemas/notification-state.schema'

export type NotificationEventType = 'impression' | 'click' | 'dismiss'

export interface NotificationEventInput {
  notificationId: string
  variantId?: string
  type: NotificationEventType
}

export type DismissSource = 'migration'

export interface DismissInput {
  /** Position of the pressed action in the variant. Absent for the X button. */
  actionIndex?: number
  variantId?: string
  source?: DismissSource
  /** Only for a migration. */
  snoozeHours?: number
}

export interface FeedRequest {
  /** What the dashboard can render. Below 2 it shows its built-in messages. */
  version?: number
  /** Random per page load. */
  load?: string
  /** Ids on screen now. */
  showing?: string[]
}

export interface DismissalMigration {
  storageKey: string
  notificationId: string
}

export interface FeedResponse {
  engineEnabled: boolean
  settings: {
    maxTilesAtOnce: number
    maxModalsPerLoad: number
  } | null
  notifications: ServedNotification[]
  /**
   * Every non-archived record that replaces a legacy browser-stored dismissal,
   * served or not, so the dashboard can carry those dismissals over.
   */
  dismissalMigrations?: DismissalMigration[]
  /** Ids that only a failed lookup left out. See the DTO. */
  uncertain?: string[]
}

// Active records change rarely and every dashboard load would otherwise read
// them, so they are held briefly in process. Settings are deliberately NOT
// cached: the engine flag is the rollback, and a rollback that takes a minute to
// apply is not a rollback.
const CANDIDATE_CACHE_MS = 60_000

const MAX_EVENTS_PER_REQUEST = 20

const FEED_VERSION = 2

const HOUR_MS = 60 * 60 * 1000

const DUPLICATE_KEY = 11000

const snoozeUntil = (now: Date, hours: number | undefined): Date | null =>
  typeof hours === 'number' && Number.isFinite(hours) && hours > 0
    ? new Date(
        now.getTime() +
          Math.min(Math.max(hours, 1), MAX_SNOOZE_HOURS) * HOUR_MS,
      )
    : null

/**
 * What the X button of a record writes. Null when the record may not be closed,
 * or has no time to come back.
 */
const closeMarks = (
  rule: { enabled?: boolean; mode?: string; snoozeHours?: number } | null,
  now: Date,
): { dismissedAt: Date; snoozedUntil?: Date } | null => {
  if (rule?.enabled !== true) return null
  if (rule.mode !== 'snooze') return { dismissedAt: now }
  const snoozedUntil = snoozeUntil(now, rule.snoozeHours)
  return snoozedUntil && { dismissedAt: now, snoozedUntil }
}

// Variant ids reach a Mongo update path (stats.byVariant.<id>), so they are
// restricted rather than trusted. A dot or a dollar in an operator-authored id
// would otherwise rewrite an unintended part of the document.
const SAFE_VARIANT_ID = /^[A-Za-z0-9_-]{1,40}$/

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name)

  private candidateCache: {
    loadedAt: number
    candidates: Candidate[]
    /** Closable ones that also have a close mark in some browsers. */
    withBrowserMark: string[]
  } | null = null

  private migrationCache: {
    loadedAt: number
    migrations: DismissalMigration[]
  } | null = null

  constructor(
    @InjectModel(DashboardNotification.name)
    private readonly notificationModel: Model<DashboardNotificationDocument>,
    @InjectModel(NotificationState.name)
    private readonly stateModel: Model<NotificationStateDocument>,
    @InjectModel(NotificationSettings.name)
    private readonly settingsModel: Model<NotificationSettingsDocument>,
    private readonly contextLoader: NotificationContextLoader,
    private readonly metrics: NotificationMetricsService,
  ) {}

  // Not awaited: the API starts without it.
  onModuleInit(): void {
    void this.insertDefaultNotices()
  }

  /**
   * Gives a new install its notifications, once. One record of somebody else is
   * enough to get none, and the settings remember it, so nothing an operator
   * wrote, changed or deleted is touched. An insert that stored only some of them
   * goes on at the next start. A notice added in a later version reaches an
   * install that stored the defaults, once (addedDefaultNotices).
   */
  async insertDefaultNotices(): Promise<void> {
    try {
      const settings = await this.getSettings()
      // The id comes from the key, so processes that start together cannot store
      // one twice, also before the unique index exists.
      const records = DEFAULT_NOTICES.map((notice) => ({
        ...notice,
        _id: new Types.ObjectId(
          createHash('sha256').update(notice.key).digest('hex').slice(0, 24),
        ),
      }))
      if (settings.defaultNoticesAt) {
        await this.addedDefaultNotices(
          records,
          settings.defaultNoticesVersion ?? 1,
        )
        return
      }
      const inUse = await this.notificationModel.exists({
        _id: { $nin: records.map((record) => record._id) },
      })
      if (!inUse) await this.storeDefaultNotices(records)
      await this.settingsModel.updateOne(
        { scope: 'default' },
        {
          $set: {
            defaultNoticesAt: new Date(),
            defaultNoticesVersion: DEFAULT_NOTICES_VERSION,
          },
        },
      )
    } catch (error) {
      this.logger.error(
        `Could not store the default notifications: ${error?.message ?? error}`,
      )
    }
  }

  /**
   * The notices added after `seen`, for an install that stored the defaults
   * (a default notice of an older version is still there). Each version is
   * applied once, so a notice an operator deleted does not come back, and one
   * an operator already added under the same key stays as it is.
   */
  private async addedDefaultNotices(
    records: Array<{ key: string; _id: Types.ObjectId }>,
    seen: number,
  ): Promise<void> {
    if (seen >= DEFAULT_NOTICES_VERSION) return
    const versionOf = (key: string) => ADDED_DEFAULT_NOTICES[key] ?? 1
    const older = records.filter((record) => versionOf(record.key) <= seen)
    const storedDefaults = await this.notificationModel.exists({
      _id: { $in: older.map((record) => record._id) },
    })
    const added = records.filter((record) => versionOf(record.key) > seen)
    if (storedDefaults && added.length) await this.storeDefaultNotices(added)
    await this.settingsModel.updateOne(
      { scope: 'default' },
      { $set: { defaultNoticesVersion: DEFAULT_NOTICES_VERSION } },
    )
  }

  private async storeDefaultNotices(records: object[]): Promise<void> {
    try {
      await this.notificationModel.insertMany(records, { ordered: false })
      this.clearCandidateCache()
      this.logger.log(`Stored ${records.length} default notifications`)
    } catch (error) {
      // One that is there already is fine. The code of the error is only the one
      // of the first record that failed.
      const errors: any[] = error?.writeErrors?.length
        ? error.writeErrors
        : [error]
      if (errors.some((each) => each?.code !== DUPLICATE_KEY)) throw error
    }
  }

  /** Read every time, never cached. See CANDIDATE_CACHE_MS. */
  async getSettings(): Promise<NotificationSettingsDocument> {
    const existing = await this.settingsModel.findOne({ scope: 'default' })
    if (existing) return existing

    // Born with the engine off, so a fresh deploy or the dev environment keeps
    // rendering the original banners until someone turns this on deliberately.
    return this.retryUpsert(() =>
      this.settingsModel.findOneAndUpdate(
        { scope: 'default' },
        { $setOnInsert: { scope: 'default', engineEnabled: false } },
        { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
      ),
    )
  }

  // Throws only when the read fails and there is no last list. A failure that the
  // last list covers is added to `failed`.
  private async loadCandidates(failed: string[]): Promise<Candidate[]> {
    const now = Date.now()
    if (
      this.candidateCache &&
      now - this.candidateCache.loadedAt < CANDIDATE_CACHE_MS
    ) {
      this.metrics.recordCandidateCache(true)
      return this.candidateCache.candidates
    }
    this.metrics.recordCandidateCache(false)

    // Schedule is applied per request by the ranker rather than here, so one
    // cached list serves every account regardless of when it is read.
    let records: any[]
    try {
      records = await this.notificationModel.find({ status: 'active' }).lean()
    } catch (error) {
      if (!this.candidateCache) throw error
      failed.push('candidates')
      this.logger.error(
        `Could not read the notifications, using the last ones: ${error?.message ?? error}`,
      )
      return this.candidateCache.candidates
    }

    const candidates: Candidate[] = records.map((record: any) => ({
      id: String(record._id),
      key: record.key,
      kind: record.kind,
      placement: record.placement,
      tone: record.tone,
      renderer: record.renderer,
      priority: record.priority,
      weight: record.weight,
      group: record.group ?? null,
      audience: record.audience ?? null,
      audiencePercent: record.audiencePercent,
      rotate: record.rotate,
      schedule: record.schedule ?? null,
      dismiss: record.dismiss ?? null,
      frequency: record.frequency ?? null,
      variants: record.variants ?? [],
      icon: record.icon,
      size: record.size,
      sticky: record.sticky,
      embedUrl: record.embedUrl,
      imageUrl: record.imageUrl,
      pages: record.pages,
      showAfterSeconds: record.showAfterSeconds,
      stats: record.stats ?? null,
      createdAt: record.createdAt ?? null,
    }))

    const withBrowserMark = records
      .filter(
        (record) => record.dismiss?.enabled && this.legacyKeys(record).length,
      )
      .map((record) => String(record._id))

    this.candidateCache = { loadedAt: now, candidates, withBrowserMark }
    return candidates
  }

  // Drafts and paused records count too: a dismissal made in the browser must
  // not come back when one of them is switched on later. Only dismissible
  // records are listed.
  private async loadDismissalMigrations(): Promise<DismissalMigration[]> {
    const now = Date.now()
    if (
      this.migrationCache &&
      now - this.migrationCache.loadedAt < CANDIDATE_CACHE_MS
    ) {
      return this.migrationCache.migrations
    }

    const records = await this.notificationModel
      .find({
        status: { $ne: 'archived' },
        $or: [
          { legacyDismissalKey: { $exists: true, $nin: [null, ''] } },
          { 'legacyDismissalKeys.0': { $exists: true } },
        ],
        // A post for an undismissable record always fails, so the browser
        // would never set its marker.
        'dismiss.enabled': true,
      })
      .select('_id legacyDismissalKey legacyDismissalKeys')
      .lean()

    const migrations: DismissalMigration[] = records.flatMap((record: any) =>
      this.legacyKeys(record).map((storageKey) => ({
        storageKey,
        notificationId: String(record._id),
      })),
    )

    this.migrationCache = { loadedAt: now, migrations }
    return migrations
  }

  private legacyKeys(record: {
    legacyDismissalKey?: string
    legacyDismissalKeys?: string[]
  }): string[] {
    const keys = [
      record.legacyDismissalKey,
      ...(record.legacyDismissalKeys ?? []),
    ].filter((key) => typeof key === 'string' && key.length > 0)
    return [...new Set(keys)]
  }

  /** Drops the cache so an edit shows up at once in a dev loop. */
  clearCandidateCache(): void {
    this.candidateCache = null
    this.migrationCache = null
  }

  async getFeed(
    user: UserDocument,
    request: FeedRequest = {},
    now = new Date(),
  ): Promise<FeedResponse> {
    const startedAt = Date.now()
    try {
      return await this.buildFeed(user, request, now, startedAt)
    } catch (error) {
      this.metrics.recordFeedError(now)
      this.logger.error(
        `Notification feed failed for ${user?._id}: ${error?.message ?? error}`,
      )
      throw error
    }
  }

  private recordOutcome(
    outcome: FeedOutcome,
    startedAt: number,
    now: Date,
    failedLookups: string[] = [],
  ): void {
    this.metrics.recordFeed({
      outcome,
      latencyMs: Date.now() - startedAt,
      failedLookups,
      at: now,
    })
  }

  // Every record this account has a state for, also one that is not active now.
  private async historyOf(
    states: any[],
    candidates: Candidate[],
  ): Promise<ReturnType<typeof noticeHistory>> {
    const keys = new Map(candidates.map((c) => [c.id, c.key]))
    const others = states
      .map((state) => state.notification)
      .filter((id) => !keys.has(String(id)))
    if (others.length) {
      const records = await this.notificationModel
        .find({ _id: { $in: others } })
        .select('_id key')
        .lean()
      for (const record of records) keys.set(String(record._id), record.key)
    }
    return noticeHistory(
      states
        .filter((state) => keys.has(String(state.notification)))
        .map((state) => ({
          ...state,
          key: keys.get(String(state.notification)),
        })),
    )
  }

  private async buildFeed(
    user: UserDocument,
    request: FeedRequest,
    now: Date,
    startedAt: number,
  ): Promise<FeedResponse> {
    // A dashboard from before version 2 does not know the new fields, so it
    // always keeps its built-in messages.
    const settings =
      request.version >= FEED_VERSION ? await this.getSettings() : null

    if (!settings || accountGroup(settings, String(user._id)) === 'old') {
      // The dashboard reads this and renders the original banners instead. No
      // other work is done, so the flag being off costs one document read.
      this.recordOutcome('engine_off', startedAt, now)
      return { engineEnabled: false, settings: null, notifications: [] }
    }

    const limits = feedLimits(settings)

    if (!settings.globalEnabled) {
      this.recordOutcome('global_off', startedAt, now)
      return { engineEnabled: true, settings: limits, notifications: [] }
    }

    // What this account adds fails alone: the rest of the feed is still served.
    const failed: string[] = []
    const lookup = async <T>(
      name: string,
      load: () => Promise<T>,
    ): Promise<T | undefined> => {
      try {
        return await load()
      } catch (error) {
        failed.push(name)
        this.logger.error(
          `Notification lookup ${name} failed for ${user._id}: ${error?.message ?? error}`,
        )
        return undefined
      }
    }

    const [candidates, freshMigrations] = await Promise.all([
      this.loadCandidates(failed),
      lookup('migrations', () => this.loadDismissalMigrations()),
    ])
    // After a failed read the last list still works. A notice that is not in it
    // may be closed in this browser only, and nobody could tell the server.
    const dismissalMigrations =
      freshMigrations ?? this.migrationCache?.migrations
    const maybeClosed = freshMigrations
      ? []
      : (this.candidateCache?.withBrowserMark ?? []).filter(
          (id) =>
            !dismissalMigrations?.some((each) => each.notificationId === id),
        )
    if (!candidates.length) {
      this.recordOutcome('no_candidates', startedAt, now, failed)
      return {
        engineEnabled: true,
        settings: limits,
        notifications: [],
        dismissalMigrations,
      }
    }

    const needs = requiredFacts(candidates)
    const needsHistory =
      needs.attributes.has('notices.dismissed') ||
      needs.attributes.has('notices.clicked')

    const [facts, states] = await Promise.all([
      this.contextLoader.build({
        user,
        settings,
        now,
        referenced: needs.attributes,
        values: needs.values,
      }),
      lookup('states', () =>
        this.stateModel
          .find({
            user: user._id,
            ...(!needsHistory && {
              notification: {
                $in: candidates.map((c) => new Types.ObjectId(c.id)),
              },
            }),
          })
          .lean(),
      ),
    ])
    const history =
      states && needsHistory
        ? await lookup('history', () => this.historyOf(states, candidates))
        : undefined

    const { served, filtered, uncertain } = selectNotifications({
      candidates,
      states:
        states?.map((state: any) => ({
          notificationId: String(state.notification),
          impressions: state.impressions,
          lastSeenAt: state.lastSeenAt,
          clickedAt: state.clickedAt,
          dismissedAt: state.dismissedAt,
          snoozedUntil: state.snoozedUntil,
          doneAt: state.doneAt,
        })) ?? null,
      maybeClosed,
      settings: {
        systemBypassesCap: settings.systemBypassesCap,
        maxModalsPerLoad: limits.maxModalsPerLoad,
      },
      baseContext: { ...facts.context, ...(history ?? UNKNOWN_HISTORY) },
      now,
      // Stable per account and page load, so the chosen copy does not change
      // under the reader between refetches.
      seed: `${user._id}:${request.load || now.toISOString().slice(0, 10)}`,
      accountId: String(user._id),
      values: facts.values,
      failedValues: facts.failedValues,
      showing: request.showing,
      checkoutIntervals: facts.checkoutIntervals,
    })

    this.metrics.recordFeed({
      outcome: served.length ? 'served' : 'zero_served',
      latencyMs: Date.now() - startedAt,
      served,
      filtered,
      failedLookups: [...failed, ...facts.failed],
      at: now,
    })

    return {
      engineEnabled: true,
      settings: limits,
      notifications: served,
      dismissalMigrations,
      ...(uncertain.length && { uncertain }),
    }
  }

  /**
   * Impressions, clicks and dismissals arrive here rather than being written by
   * the feed: react-query refetches and prefetches would otherwise inflate every
   * counter.
   */
  async recordEvents(
    user: UserDocument,
    events: NotificationEventInput[],
  ): Promise<{ recorded: number }> {
    if (!Array.isArray(events) || !events.length) return { recorded: 0 }
    if (events.length > MAX_EVENTS_PER_REQUEST) {
      throw new BadRequestException(
        `At most ${MAX_EVENTS_PER_REQUEST} events per request.`,
      )
    }

    const byId = new Map<string, NotificationEventInput[]>()
    for (const event of events) {
      if (!Types.ObjectId.isValid(String(event?.notificationId))) continue
      if (!['impression', 'click', 'dismiss'].includes(event?.type)) continue
      const id = String(event.notificationId)
      byId.set(id, [...(byId.get(id) ?? []), event])
    }
    if (!byId.size) return { recorded: 0 }

    // Only count events for records that exist, so a stale or invented id cannot
    // create state rows. The dismiss rule comes along because a dismissal has to
    // be allowed before it is recorded, and the variant ids because only those
    // may become keys in the stats.
    const known = await this.notificationModel
      .find({ _id: { $in: [...byId.keys()].map((id) => new Types.ObjectId(id)) } })
      .select('_id dismiss variants.id')
      .lean()
    const knownIds = new Set(known.map((n: any) => String(n._id)))
    const dismissRules = new Map<string, any>(
      known.map((n: any) => [String(n._id), n.dismiss ?? {}]),
    )
    const variantIds = new Map<string, Set<string>>(
      known.map((n: any) => [
        String(n._id),
        new Set<string>((n.variants ?? []).map((v: any) => v?.id)),
      ]),
    )

    const stateOps: AnyBulkWriteOperation[] = []
    const views: Array<{ notificationId: string; variantId?: string }> = []
    const counted: Array<{
      notificationId: string
      type: NotificationEventType
    }> = []
    const statsById = new Map<string, Record<string, number>>()
    const now = new Date()
    let recorded = 0

    for (const [id, group] of byId) {
      if (!knownIds.has(id)) continue
      const notificationId = new Types.ObjectId(id)

      const stateSet: Record<string, unknown> = {}
      const statsInc: Record<string, number> = {}
      statsById.set(id, statsInc)

      for (const event of group) {
        const variantId =
          event.variantId &&
          SAFE_VARIANT_ID.test(event.variantId) &&
          variantIds.get(id)?.has(event.variantId)
            ? event.variantId
            : undefined

        if (event.type === 'impression') {
          if (!stateSet['lastSeenAt']) {
            views.push({ notificationId: id, variantId })
          }
          stateSet['lastSeenAt'] = now
          if (variantId) stateSet['lastVariantId'] = variantId
        } else if (event.type === 'click') {
          stateSet['clickedAt'] = now
          this.addToStats(statsInc, 'clicks', variantId)
          counted.push({ notificationId: id, type: 'click' })
        } else {
          // A dismissal has to be permitted before it is honoured. Without this
          // check one request could set dismissedAt on an operational alert,
          // which the ranker then treats as permanently cleared, and a past-due
          // or verification warning would never be shown to that account again.
          const marks = closeMarks(dismissRules.get(id), now)
          if (!marks) continue
          Object.assign(stateSet, marks)
          this.addToStats(statsInc, 'dismisses', variantId)
          counted.push({ notificationId: id, type: 'dismiss' })
        }
        recorded += 1
      }

      // Nothing to write means nothing to upsert. Without this a skipped event,
      // such as a dismissal of something that cannot be dismissed, would still
      // create an empty state row.
      if (Object.keys(stateSet).length) {
        stateOps.push({
          updateOne: {
            filter: { user: user._id, notification: notificationId },
            update: {
              $set: stateSet,
              $setOnInsert: {
                user: user._id,
                notification: notificationId,
                firstSeenAt: now,
              },
            },
            upsert: true,
          },
        })
      }
    }

    if (stateOps.length) {
      // Unordered, so one collision does not stop the writes after it.
      await this.retryUpsert(() =>
        this.stateModel.bulkWrite(stateOps, { ordered: false }),
      )
    }

    const countedViews = await Promise.all(
      views.map((view) => this.countView(user._id, view.notificationId, now)),
    )
    views.forEach(({ notificationId, variantId }, index) => {
      if (!countedViews[index]) return
      this.addToStats(statsById.get(notificationId), 'impressions', variantId)
      counted.push({ notificationId, type: 'impression' })
    })

    const notificationOps: AnyBulkWriteOperation[] = [...statsById]
      .filter(([, inc]) => Object.keys(inc).length)
      .map(([id, $inc]) => ({
        updateOne: { filter: { _id: new Types.ObjectId(id) }, update: { $inc } },
      }))

    // Counted only once the account state is saved.
    for (const event of counted) {
      this.metrics.recordEvent({ ...event, at: now })
    }
    if (notificationOps.length) {
      await this.notificationModel.bulkWrite(notificationOps)
    }

    return { recorded }
  }

  private addToStats(
    inc: Record<string, number>,
    counter: 'impressions' | 'clicks' | 'dismisses' | 'migratedDismisses',
    variantId?: string,
  ): void {
    const paths = [`stats.${counter}`]
    if (variantId) paths.push(`stats.byVariant.${variantId}.${counter}`)
    for (const path of paths) inc[path] = (inc[path] ?? 0) + 1
  }

  // Two first writes of one row can meet. The second then fails on the unique
  // index, and finds the row when it runs again.
  private async retryUpsert<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write()
    } catch (error) {
      if (error?.code !== DUPLICATE_KEY) throw error
      return write()
    }
  }

  /**
   * One view per account, record and UTC day goes into the totals. True when
   * this call is the one that counts. The row exists already.
   */
  private async countView(
    userId: Types.ObjectId,
    notificationId: string,
    now: Date,
  ): Promise<boolean> {
    const today = now.toISOString().slice(0, 10)
    const result = await this.stateModel.updateOne(
      {
        user: userId,
        notification: new Types.ObjectId(notificationId),
        countedDay: { $ne: today },
      },
      { $set: { countedDay: today }, $inc: { impressions: 1 } },
    )
    return result.modifiedCount === 1
  }

  /**
   * Closes a record for one account. The hours always come from the record. A
   * 'done' action closes it for good and 'snooze' for its hours, whatever the
   * close mode. The X button, and a link that closes the record, follow the
   * mode; the link also stores the click.
   *
   * A 'migration' source carries over a dismissal the legacy banner stored in
   * the browser. It may target any non-archived record with a legacy key,
   * including one that was never served. The caller's snoozeHours wins over the
   * record's own period unless the record is permanent. Without it the record is
   * closed for good.
   */
  async dismiss(
    user: UserDocument,
    notificationId: string,
    input: DismissInput = {},
  ): Promise<{ success: true }> {
    if (!Types.ObjectId.isValid(notificationId)) {
      throw new BadRequestException('Unknown notification.')
    }

    const migration = input.source === 'migration'

    const notification: any = await this.notificationModel
      .findById(notificationId)
      .select(
        'dismiss status legacyDismissalKey legacyDismissalKeys variants.id variants.actions',
      )
      .lean()
    if (!notification) throw new BadRequestException('Unknown notification.')
    if (migration && notification.status === 'archived') {
      throw new BadRequestException('Unknown notification.')
    }
    if (migration && !this.legacyKeys(notification).length) {
      throw new BadRequestException(
        'That notification replaces no stored dismissal.',
      )
    }

    const rule = notification.dismiss
    if (rule?.enabled !== true) {
      throw new BadRequestException('That notification cannot be dismissed.')
    }

    const now = new Date()
    const variant = (notification.variants ?? []).find(
      (each: any) =>
        each?.id === input.variantId && SAFE_VARIANT_ID.test(each?.id),
    )
    let action: NotificationAction | undefined
    if (!migration && input.actionIndex !== undefined) {
      action = variant?.actions?.[input.actionIndex]
      if (!action) throw new BadRequestException('Unknown action.')
    }
    const clicked = action && !['snooze', 'done'].includes(action.type)

    let marks: { snoozedUntil?: Date; dismissedAt?: Date; doneAt?: Date } | null
    if (action?.type === 'done') {
      marks = { doneAt: now }
    } else if (action?.type === 'snooze') {
      const snoozedUntil = snoozeUntil(now, action.hours)
      marks = snoozedUntil && { snoozedUntil }
    } else if (migration && input.snoozeHours === undefined) {
      // The browser stored a flag without a time, so it never comes back.
      marks = { dismissedAt: now, doneAt: now }
    } else {
      marks = closeMarks(
        migration ? { ...rule, snoozeHours: input.snoozeHours } : rule,
        now,
      )
    }
    if (!marks) {
      throw new BadRequestException(
        'That notification has no time to come back.',
      )
    }

    // A carry-over never shortens a snooze the account already has.
    const { snoozedUntil, ...rest } = marks
    const keepLater = migration && Boolean(snoozedUntil)
    const set = {
      ...(keepLater ? rest : marks),
      ...(clicked && { clickedAt: now }),
    }

    await this.retryUpsert(() =>
      this.stateModel.updateOne(
        { user: user._id, notification: new Types.ObjectId(notificationId) },
        {
          $set: set,
          ...(keepLater ? { $max: { snoozedUntil } } : {}),
          $setOnInsert: {
            user: user._id,
            notification: new Types.ObjectId(notificationId),
            firstSeenAt: now,
          },
        },
        { upsert: true },
      ),
    )

    const stats: Record<string, number> = {}
    this.addToStats(
      stats,
      migration ? 'migratedDismisses' : 'dismisses',
      migration ? undefined : variant?.id,
    )
    if (clicked) this.addToStats(stats, 'clicks', variant.id)
    await this.notificationModel.updateOne(
      { _id: notificationId },
      { $inc: stats },
    )
    this.metrics.recordEvent({
      notificationId,
      type: 'dismiss',
      migrated: migration,
      at: now,
    })
    if (clicked) {
      this.metrics.recordEvent({ notificationId, type: 'click', at: now })
    }

    return { success: true }
  }
}
