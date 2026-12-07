import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { AnyBulkWriteOperation, Model, Types } from 'mongoose'
import { ApiKey, SERVER_MADE_KEY_SOURCES } from '../auth/schemas/api-key.schema'
import { Device } from '../gateway/schemas/device.schema'
import { SMS } from '../gateway/schemas/sms.schema'
import { Subscription } from '../billing/schemas/subscription.schema'
import { User, UserDocument } from './schemas/user.schema'

// Owns user.rollup. This is the only place the counts behind it are derived, so
// the stored numbers can be read elsewhere rather than the aggregation being
// reimplemented, which would risk a preview disagreeing with the live feed.
//
// Nothing here runs on the message send path. The rollup holds device and API
// key facts, which change rarely; the message counts it deliberately does not
// hold are counted on demand, against the same windows as the quota gate.

/**
 * The earliest date an account actually paid, across its paid subscriptions.
 *
 * Each row's effective date is the provider's start date where it reported one,
 * else when we recorded the row. Taking the minimum of those rather than reading
 * one chosen row matters because the two orderings can disagree.
 */
function earliestPaymentDate(
  subscriptions: Array<{ createdAt?: Date; subscriptionStartDate?: Date }>,
): Date | undefined {
  let earliest: Date | undefined
  for (const subscription of subscriptions || []) {
    const effective =
      subscription?.subscriptionStartDate ?? subscription?.createdAt
    if (!effective) continue
    const at = new Date(effective)
    if (!earliest || at < earliest) earliest = at
  }
  return earliest
}

interface RollupFacts {
  deviceCount: number
  apiKeyCount: number
  totalSentSms: number
  minAppVersionCode?: number
}

@Injectable()
export class UserRollupService {
  private readonly logger = new Logger(UserRollupService.name)

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Device.name) private readonly deviceModel: Model<any>,
    @InjectModel(ApiKey.name) private readonly apiKeyModel: Model<any>,
    @InjectModel(SMS.name) private readonly smsModel: Model<any>,
    @InjectModel(Subscription.name)
    private readonly subscriptionModel: Model<any>,
  ) {}

  /** Recompute one account from source and store it. */
  async recomputeForUser(userId: Types.ObjectId | string): Promise<void> {
    const id = new Types.ObjectId(String(userId))
    const facts = await this.factsFor(id)
    // timestamps off: the rollup is derived telemetry, and bumping updatedAt
    // would make a maintenance write indistinguishable from a real change to
    // the account.
    await this.userModel.updateOne(
      { _id: id },
      { $set: this.toUpdate(facts) },
      { timestamps: false },
    )
  }

  /**
   * Called when an account's devices or API keys change. A recount rather than a
   * delta: it is a single indexed read on a small collection, and it cannot
   * drift the way a missed increment would.
   *
   * Never throws. This keeps derived reporting data current; it must not be able
   * to fail a device registration or an API key revocation, and the nightly
   * sweep repairs anything a failure here leaves stale.
   */
  async refreshQuietly(userId: Types.ObjectId | string | undefined): Promise<void> {
    if (!userId) return
    try {
      await this.recomputeForUser(userId)
    } catch (error) {
      this.logger.warn(
        `Could not refresh rollup for ${String(userId)}: ${error?.message ?? error}`,
      )
    }
  }

  /**
   * The same facts for many accounts in two aggregations rather than two queries
   * each.
   *
   * This matters more than it looks: the application runs in Europe and the
   * database in us-east-1, so a round trip costs about 90ms. Measured against
   * production, the per-account path took 562ms, which is nearly six hours for
   * the whole base and would have been repeated by the nightly sweep. Grouping
   * server side also keeps the result small, which is the shape this database's
   * egress bill wants.
   */
  private async factsForMany(
    userIds: Types.ObjectId[],
  ): Promise<Map<string, RollupFacts>> {
    const [devices, apiKeys] = await Promise.all([
      this.deviceModel.aggregate([
        { $match: { user: { $in: userIds } } },
        {
          $group: {
            _id: '$user',
            deviceCount: { $sum: 1 },
            totalSentSms: { $sum: { $ifNull: ['$sentSMSCount', 0] } },
            // Same precedence the dashboard uses: the heartbeat-reported build
            // wins over the one recorded at registration.
            minAppVersionCode: {
              $min: {
                $ifNull: ['$appVersionInfo.versionCode', '$appVersionCode'],
              },
            },
          },
        },
      ]),
      this.apiKeyModel.aggregate([
        // A phone's sign-in key or an app's key is not a key for the user's own code
        { $match: { user: { $in: userIds }, source: { $nin: SERVER_MADE_KEY_SOURCES } } },
        {
          $group: {
            _id: '$user',
            // Only unrevoked keys count, but the pass has to see all of them to
            // derive the first one, so it is one group rather than two queries.
            apiKeyCount: {
              $sum: {
                $cond: [
                  { $eq: [{ $ifNull: ['$revokedAt', null] }, null] },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
    ])

    const byId = new Map<string, RollupFacts>()
    for (const id of userIds) {
      byId.set(String(id), {
        deviceCount: 0,
        apiKeyCount: 0,
        totalSentSms: 0,
        minAppVersionCode: undefined,
      })
    }
    for (const row of devices as any[]) {
      const facts = byId.get(String(row._id))
      if (!facts) continue
      facts.deviceCount = row.deviceCount ?? 0
      facts.totalSentSms = row.totalSentSms ?? 0
      facts.minAppVersionCode =
        typeof row.minAppVersionCode === 'number'
          ? row.minAppVersionCode
          : undefined
    }
    for (const row of apiKeys as any[]) {
      const facts = byId.get(String(row._id))
      if (facts) facts.apiKeyCount = row.apiKeyCount ?? 0
    }
    return byId
  }

  private async factsFor(userId: Types.ObjectId): Promise<RollupFacts> {
    // Projected: device documents carry around ten telemetry subdocuments now,
    // and none of them are wanted here.
    const devices = await this.deviceModel
      .find({ user: userId })
      .select('sentSMSCount appVersionCode appVersionInfo.versionCode')
      .lean()

    const apiKeyCount = await this.apiKeyModel.countDocuments({
      user: userId,
      revokedAt: null,
      source: { $nin: SERVER_MADE_KEY_SOURCES },
    })

    let totalSentSms = 0
    let minAppVersionCode: number | undefined
    for (const device of devices) {
      totalSentSms += device.sentSMSCount || 0
      // Same precedence the dashboard uses: the heartbeat-reported version wins
      // over the one recorded at registration.
      const code =
        typeof device.appVersionInfo?.versionCode === 'number'
          ? device.appVersionInfo.versionCode
          : typeof device.appVersionCode === 'number'
            ? device.appVersionCode
            : undefined
      if (code !== undefined) {
        minAppVersionCode =
          minAppVersionCode === undefined
            ? code
            : Math.min(minAppVersionCode, code)
      }
    }

    return {
      deviceCount: devices.length,
      apiKeyCount,
      totalSentSms,
      minAppVersionCode,
    }
  }

  private toUpdate(facts: RollupFacts): Record<string, unknown> {
    const update: Record<string, unknown> = {
      'rollup.deviceCount': facts.deviceCount,
      'rollup.apiKeyCount': facts.apiKeyCount,
      'rollup.totalSentSms': facts.totalSentSms,
      'rollup.computedAt': new Date(),
    }
    // Absent rather than zero when no device reported a version: zero would read
    // as an ancient build and wrongly target the account for an update prompt.
    if (facts.minAppVersionCode === undefined) {
      update['rollup.minAppVersionCode'] = null
    } else {
      update['rollup.minAppVersionCode'] = facts.minAppVersionCode
    }
    return update
  }

  /**
   * Recompute every account in batches. Used by the nightly job. Returns how many accounts were written.
   */
  async recomputeAll(options?: {
    batchSize?: number
    onlyMissing?: boolean
    /** Recompute anything not measured within this many days. */
    staleAfterDays?: number
    /** Stop after this many accounts, so a repair pass stays bounded. */
    maxAccounts?: number
  }): Promise<number> {
    const batchSize = options?.batchSize ?? 500
    const maxAccounts = options?.maxAccounts ?? Infinity

    const missing = { 'rollup.computedAt': { $exists: false } }
    let filter: Record<string, unknown> = {}
    if (options?.staleAfterDays !== undefined) {
      // Repair shape: never measured, or measured too long ago to trust. A missed
      // change hook leaves a stale rollup that nothing else would notice.
      const cutoff = new Date(
        Date.now() - options.staleAfterDays * 24 * 60 * 60 * 1000,
      )
      filter = {
        $or: [missing, { 'rollup.computedAt': { $lt: cutoff } }],
      }
    } else if (options?.onlyMissing) {
      filter = missing
    }

    let processed = 0
    let lastId: Types.ObjectId | undefined

    for (;;) {
      if (processed >= maxAccounts) break
      const remaining = maxAccounts - processed
      const page = await this.userModel
        .find(lastId ? { ...filter, _id: { $gt: lastId } } : filter)
        .select('_id')
        .sort({ _id: 1 })
        .limit(Math.min(batchSize, remaining))
        .lean()

      if (!page.length) break

      const ids = page.map((row) => row._id as Types.ObjectId)
      const facts = await this.factsForMany(ids)
      const operations: AnyBulkWriteOperation[] = ids.map((id) => ({
        updateOne: {
          filter: { _id: id },
          update: { $set: this.toUpdate(facts.get(String(id))) },
          timestamps: false,
        },
      }))

      if (operations.length) {
        await this.userModel.bulkWrite(operations)
      }
      processed += page.length
      lastId = page[page.length - 1]._id as Types.ObjectId
    }

    return processed
  }
}
