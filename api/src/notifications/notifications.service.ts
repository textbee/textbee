import { BadRequestException, Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { AnyBulkWriteOperation, Model, Types } from 'mongoose'
import { UserDocument } from '../users/schemas/user.schema'
import { NotificationContextLoader } from './context-loader'
import {
  FeedOutcome,
  NotificationMetricsService,
} from './notification-metrics.service'
import { referencedAttributes } from './rules/condition-evaluator'
import {
  Candidate,
  selectNotifications,
  ServedNotification,
} from './rules/notification-ranker'
import {
  DashboardNotification,
  DashboardNotificationDocument,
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
}

// Active records change rarely and every dashboard load would otherwise read
// them, so they are held briefly in process. Settings are deliberately NOT
// cached: the engine flag is the rollback, and a rollback that takes a minute to
// apply is not a rollback.
const CANDIDATE_CACHE_MS = 60_000

const MAX_EVENTS_PER_REQUEST = 20

// Variant ids reach a Mongo update path (stats.byVariant.<id>), so they are
// restricted rather than trusted. A dot or a dollar in an operator-authored id
// would otherwise rewrite an unintended part of the document.
const SAFE_VARIANT_ID = /^[A-Za-z0-9_-]{1,40}$/

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name)

  private candidateCache: {
    loadedAt: number
    candidates: Candidate[]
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

  /** Read every time, never cached. See CANDIDATE_CACHE_MS. */
  async getSettings(): Promise<NotificationSettingsDocument> {
    const existing = await this.settingsModel.findOne({ scope: 'default' })
    if (existing) return existing

    // Born with the engine off, so a fresh deploy or the dev environment keeps
    // rendering the original banners until someone turns this on deliberately.
    return this.settingsModel.findOneAndUpdate(
      { scope: 'default' },
      { $setOnInsert: { scope: 'default', engineEnabled: false } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    )
  }

  private engineEnabledFor(
    settings: NotificationSettingsDocument,
    userId: Types.ObjectId,
  ): boolean {
    if (settings.engineEnabled) return true
    // The allowlist is how the engine gets proven against production data with
    // an audience of one. It only matters while the flag is off.
    return (settings.engineEnabledForUserIds || []).includes(String(userId))
  }

  private async loadCandidates(): Promise<Candidate[]> {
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
    const records = await this.notificationModel
      .find({ status: 'active' })
      .lean()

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
      schedule: record.schedule ?? null,
      dismiss: record.dismiss ?? null,
      frequency: record.frequency ?? null,
      variants: record.variants ?? [],
      stats: record.stats ?? null,
      createdAt: record.createdAt ?? null,
    }))

    this.candidateCache = { loadedAt: now, candidates }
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
        legacyDismissalKey: { $exists: true, $nin: [null, ''] },
        // A post for an undismissable record always fails, so the browser
        // would never set its marker.
        'dismiss.enabled': true,
      })
      .select('_id legacyDismissalKey')
      .lean()

    const migrations: DismissalMigration[] = records
      .filter(
        (record: any) =>
          typeof record.legacyDismissalKey === 'string' &&
          record.legacyDismissalKey.length > 0,
      )
      .map((record: any) => ({
        storageKey: record.legacyDismissalKey,
        notificationId: String(record._id),
      }))

    this.migrationCache = { loadedAt: now, migrations }
    return migrations
  }

  /** Drops the cache so an edit shows up at once in a dev loop. */
  clearCandidateCache(): void {
    this.candidateCache = null
    this.migrationCache = null
  }

  async getFeed(user: UserDocument, now = new Date()): Promise<FeedResponse> {
    const startedAt = Date.now()
    try {
      return await this.buildFeed(user, now, startedAt)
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
  ): void {
    this.metrics.recordFeed({
      outcome,
      latencyMs: Date.now() - startedAt,
      at: now,
    })
  }

  private async buildFeed(
    user: UserDocument,
    now: Date,
    startedAt: number,
  ): Promise<FeedResponse> {
    const settings = await this.getSettings()

    if (!this.engineEnabledFor(settings, user._id)) {
      // The dashboard reads this and renders the original banners instead. No
      // other work is done, so the flag being off costs one document read.
      this.recordOutcome('engine_off', startedAt, now)
      return { engineEnabled: false, settings: null, notifications: [] }
    }

    if (!settings.globalEnabled) {
      this.recordOutcome('global_off', startedAt, now)
      return {
        engineEnabled: true,
        settings: {
          maxTilesAtOnce: settings.maxTilesAtOnce,
          maxModalsPerLoad: settings.maxModalsPerLoad,
        },
        notifications: [],
      }
    }

    const [candidates, dismissalMigrations] = await Promise.all([
      this.loadCandidates(),
      this.loadDismissalMigrations(),
    ])
    if (!candidates.length) {
      this.recordOutcome('no_candidates', startedAt, now)
      return {
        engineEnabled: true,
        settings: {
          maxTilesAtOnce: settings.maxTilesAtOnce,
          maxModalsPerLoad: settings.maxModalsPerLoad,
        },
        notifications: [],
        dismissalMigrations,
      }
    }

    const referenced = new Set<string>()
    for (const candidate of candidates) {
      for (const key of referencedAttributes(candidate.audience as any)) {
        referenced.add(key)
      }
    }

    const [context, states] = await Promise.all([
      this.contextLoader.build({ user, settings, now, referenced }),
      this.stateModel
        .find({
          user: user._id,
          notification: { $in: candidates.map((c) => new Types.ObjectId(c.id)) },
        })
        .lean(),
    ])

    const { served, filtered } = selectNotifications({
      candidates,
      states: states.map((state: any) => ({
        notificationId: String(state.notification),
        impressions: state.impressions,
        lastSeenAt: state.lastSeenAt,
        clickedAt: state.clickedAt,
        dismissedAt: state.dismissedAt,
        snoozedUntil: state.snoozedUntil,
      })),
      settings: {
        maxTilesAtOnce: settings.maxTilesAtOnce,
        maxModalsPerLoad: settings.maxModalsPerLoad,
        systemBypassesCap: settings.systemBypassesCap,
      },
      baseContext: context,
      now,
      // Stable per account per day, so the chosen copy does not change under
      // the reader between refetches.
      seed: `${user._id}:${now.toISOString().slice(0, 10)}`,
      // Lets an authored link carry who is clicking, which is how the feedback
      // form prefills its name and email fields.
      tokens: {
        'user.id': String(user._id),
        'user.name': (user as any).name,
        'user.email': (user as any).email,
      },
    })

    this.metrics.recordFeed({
      outcome: served.length ? 'served' : 'zero_served',
      latencyMs: Date.now() - startedAt,
      userId: String(user._id),
      served,
      filtered,
      at: now,
    })

    return {
      engineEnabled: true,
      settings: {
        maxTilesAtOnce: settings.maxTilesAtOnce,
        maxModalsPerLoad: settings.maxModalsPerLoad,
      },
      notifications: served,
      dismissalMigrations,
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
    const counted: Array<{
      notificationId: string
      type: NotificationEventType
    }> = []
    const notificationOps: AnyBulkWriteOperation[] = []
    const now = new Date()
    let recorded = 0

    for (const [id, group] of byId) {
      if (!knownIds.has(id)) continue
      const notificationId = new Types.ObjectId(id)

      const stateSet: Record<string, unknown> = {}
      const stateInc: Record<string, number> = {}
      const statsInc: Record<string, number> = {}

      for (const event of group) {
        const variantId =
          event.variantId &&
          SAFE_VARIANT_ID.test(event.variantId) &&
          variantIds.get(id)?.has(event.variantId)
            ? event.variantId
            : undefined

        if (event.type === 'impression') {
          stateInc['impressions'] = (stateInc['impressions'] ?? 0) + 1
          stateSet['lastSeenAt'] = now
          if (variantId) stateSet['lastVariantId'] = variantId
          statsInc['stats.impressions'] = (statsInc['stats.impressions'] ?? 0) + 1
          if (variantId) {
            const path = `stats.byVariant.${variantId}.impressions`
            statsInc[path] = (statsInc[path] ?? 0) + 1
          }
        } else if (event.type === 'click') {
          stateSet['clickedAt'] = now
          statsInc['stats.clicks'] = (statsInc['stats.clicks'] ?? 0) + 1
          if (variantId) {
            const path = `stats.byVariant.${variantId}.clicks`
            statsInc[path] = (statsInc[path] ?? 0) + 1
          }
        } else {
          // A dismissal has to be permitted before it is honoured. Without this
          // check one request could set dismissedAt on an operational alert,
          // which the ranker then treats as permanently cleared, and a past-due
          // or verification warning would never be shown to that account again.
          const rule = dismissRules.get(id)
          if (rule?.enabled !== true) continue
          stateSet['dismissedAt'] = now
          // Mirrors the dismiss endpoint. For a snooze-mode record the ranker
          // reads snoozedUntil, not dismissedAt, so writing only the latter
          // would record a dismissal that changed nothing. That is the path the
          // legacy migration uses, so it would have quietly failed to carry over
          // the dismissals it exists to carry.
          const snoozeFrom = this.snoozeUntil(rule, now)
          if (snoozeFrom) stateSet['snoozedUntil'] = snoozeFrom
          statsInc['stats.dismisses'] = (statsInc['stats.dismisses'] ?? 0) + 1
          if (variantId) {
            const path = `stats.byVariant.${variantId}.dismisses`
            statsInc[path] = (statsInc[path] ?? 0) + 1
          }
        }
        counted.push({ notificationId: id, type: event.type })
        recorded += 1
      }

      // Nothing to write means nothing to upsert. Without this a skipped event,
      // such as a dismissal of something that cannot be dismissed, would still
      // create an empty state row.
      if (Object.keys(stateSet).length || Object.keys(stateInc).length) {
        stateOps.push({
          updateOne: {
            filter: { user: user._id, notification: notificationId },
            update: {
              ...(Object.keys(stateSet).length ? { $set: stateSet } : {}),
              ...(Object.keys(stateInc).length ? { $inc: stateInc } : {}),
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

      if (Object.keys(statsInc).length) {
        notificationOps.push({
          updateOne: { filter: { _id: notificationId }, update: { $inc: statsInc } },
        })
      }
    }

    if (stateOps.length) await this.stateModel.bulkWrite(stateOps)
    // Counted only once the account state is saved.
    for (const event of counted) {
      this.metrics.recordEvent({ ...event, at: now })
    }
    if (notificationOps.length) {
      await this.notificationModel.bulkWrite(notificationOps)
    }

    return { recorded }
  }

  /**
   * When a dismissal should hide a record until a later time rather than for
   * good. Null for permanent and session modes, which the ranker reads from
   * dismissedAt instead.
   */
  private snoozeUntil(
    rule: { mode?: string; snoozeHours?: number } | undefined | null,
    now: Date,
    requestedHours?: number,
  ): Date | null {
    if ((rule?.mode ?? 'permanent') !== 'snooze') return null
    const hours =
      typeof requestedHours === 'number' && Number.isFinite(requestedHours)
        ? Math.min(Math.max(requestedHours, 1), 24 * 365)
        : rule?.snoozeHours
    if (!hours) return null
    return new Date(now.getTime() + hours * 60 * 60 * 1000)
  }

  /**
   * A 'migration' source carries over a dismissal the legacy banner stored in
   * the browser. It may target any non-archived record with a
   * legacyDismissalKey, including one that was never served, and the caller's
   * snoozeHours wins over the record's own period unless the record is
   * permanent.
   */
  async dismiss(
    user: UserDocument,
    notificationId: string,
    snoozeHours?: number,
    source?: DismissSource,
  ): Promise<{ success: true }> {
    if (!Types.ObjectId.isValid(notificationId)) {
      throw new BadRequestException('Unknown notification.')
    }

    const migration = source === 'migration'

    const notification = await this.notificationModel
      .findById(notificationId)
      .select('dismiss status legacyDismissalKey')
      .lean()
    if (!notification) throw new BadRequestException('Unknown notification.')
    if (migration && (notification as any).status === 'archived') {
      throw new BadRequestException('Unknown notification.')
    }
    if (migration && !(notification as any).legacyDismissalKey) {
      throw new BadRequestException(
        'That notification replaces no stored dismissal.',
      )
    }

    const rule = (notification as any).dismiss
    if (rule?.enabled !== true) {
      throw new BadRequestException('That notification cannot be dismissed.')
    }

    const now = new Date()
    const update: Record<string, unknown> = { dismissedAt: now }
    const mode = rule?.mode ?? 'permanent'
    const snoozedUntil = this.snoozeUntil(
      migration && mode !== 'permanent' ? { ...rule, mode: 'snooze' } : rule,
      now,
      snoozeHours,
    )
    // A carry-over never shortens a snooze the account already has.
    const keepLater = migration && Boolean(snoozedUntil)
    if (snoozedUntil && !keepLater) update.snoozedUntil = snoozedUntil

    await this.stateModel.updateOne(
      { user: user._id, notification: new Types.ObjectId(notificationId) },
      {
        $set: update,
        ...(keepLater ? { $max: { snoozedUntil } } : {}),
        $setOnInsert: {
          user: user._id,
          notification: new Types.ObjectId(notificationId),
          firstSeenAt: now,
        },
      },
      { upsert: true },
    )

    await this.notificationModel.updateOne(
      { _id: notificationId },
      {
        $inc: {
          [migration ? 'stats.migratedDismisses' : 'stats.dismisses']: 1,
        },
      },
    )
    this.metrics.recordEvent({
      notificationId,
      type: 'dismiss',
      migrated: migration,
      at: now,
    })

    return { success: true }
  }
}
