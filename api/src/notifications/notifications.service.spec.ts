import { BadRequestException } from '@nestjs/common'
import { Types } from 'mongoose'
import { NotificationMetricsService } from './notification-metrics.service'
import { DEFAULT_NOTICES, DEFAULT_NOTICES_VERSION } from './default-notices'
import { UNKNOWN_FACT } from './rules/types'
import { NotificationsService } from './notifications.service'

const USER_ID = new Types.ObjectId('507f1f77bcf86cd799439011')
const OTHER_USER_ID = new Types.ObjectId('507f1f77bcf86cd799439022')
const NOTIFICATION_ID = new Types.ObjectId('507f1f77bcf86cd7994390aa')

const V2 = { version: 2 }

const user = (id = USER_ID) => ({ _id: id }) as any

const chain = (result: any) => {
  const node: any = {}
  node.select = jest.fn().mockReturnValue(node)
  node.populate = jest.fn().mockReturnValue(node)
  node.sort = jest.fn().mockReturnValue(node)
  node.limit = jest.fn().mockReturnValue(node)
  node.lean = jest.fn().mockResolvedValue(result)
  return node
}

const activeRecord = (over: Record<string, any> = {}) => ({
  _id: NOTIFICATION_ID,
  key: 'upgrade-to-pro',
  kind: 'campaign',
  placement: 'tile',
  tone: 'promo',
  renderer: 'standard',
  priority: 1,
  weight: 1,
  group: null,
  audience: null,
  schedule: null,
  dismiss: { enabled: true, mode: 'permanent' },
  frequency: null,
  variants: [{ id: 'v1', title: 'Go Pro', weight: 1 }],
  stats: {},
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  ...over,
})

const build = (settingsOver: Record<string, any> = {}, records: any[] = []) => {
  const settings: Record<string, any> = {
    scope: 'default',
    engineEnabled: false,
    engineEnabledForUserIds: [],
    globalEnabled: true,
    maxTilesAtOnce: 2,
    maxModalsPerLoad: 1,
    systemBypassesCap: true,
    latestAppVersionCode: 20,
    ...settingsOver,
  }

  const notificationModel: any = {
    find: jest.fn().mockImplementation(() => chain(records)),
    findById: jest.fn().mockImplementation(() => chain(records[0] ?? null)),
    updateOne: jest.fn().mockResolvedValue(undefined),
    bulkWrite: jest.fn().mockResolvedValue(undefined),
  }
  const stateModel: any = {
    find: jest.fn().mockImplementation(() => chain([])),
    updateOne: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    bulkWrite: jest.fn().mockResolvedValue(undefined),
  }
  const settingsModel: any = {
    findOne: jest.fn().mockResolvedValue(settings),
    findOneAndUpdate: jest.fn().mockResolvedValue(settings),
  }
  const contextLoader: any = {
    build: jest
      .fn()
      .mockResolvedValue({ context: {}, values: {}, failed: [] }),
  }
  const metrics: any = {
    recordFeed: jest.fn(),
    recordFeedError: jest.fn(),
    recordCandidateCache: jest.fn(),
    recordEvent: jest.fn(),
  }

  const service = new NotificationsService(
    notificationModel,
    stateModel,
    settingsModel,
    contextLoader,
    metrics,
  )

  return {
    service,
    notificationModel,
    stateModel,
    settingsModel,
    contextLoader,
    metrics,
    settings,
  }
}

/** Calls to notificationModel.find for the active candidate list only. */
const candidateQueries = (notificationModel: any) =>
  notificationModel.find.mock.calls.filter(
    ([filter]: any[]) => filter?.status === 'active',
  )

describe('NotificationsService feed and the engine flag', () => {
  it('does no work at all when the engine is off', async () => {
    const t = build({ engineEnabled: false }, [activeRecord()])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed).toEqual({
      engineEnabled: false,
      settings: null,
      notifications: [],
    })
    // The dashboard renders its original banners on this answer, so nothing
    // beyond the settings read should have happened.
    expect(t.notificationModel.find).not.toHaveBeenCalled()
    expect(t.stateModel.find).not.toHaveBeenCalled()
    expect(t.contextLoader.build).not.toHaveBeenCalled()
  })

  it('reads settings without caching them, so a rollback applies at once', async () => {
    const t = build({ engineEnabled: false })

    await t.service.getFeed(user(), V2)
    await t.service.getFeed(user(), V2)
    await t.service.getFeed(user(), V2)

    expect(t.settingsModel.findOne).toHaveBeenCalledTimes(3)
  })

  it('turns the engine on for an allowlisted account only', async () => {
    const t = build(
      { engineEnabled: false, engineEnabledForUserIds: [String(USER_ID)] },
      [activeRecord()],
    )

    const allowlisted = await t.service.getFeed(user(USER_ID), V2)
    expect(allowlisted.engineEnabled).toBe(true)
    expect(allowlisted.notifications.map((n) => n.key)).toEqual([
      'upgrade-to-pro',
    ])

    const control = await t.service.getFeed(user(OTHER_USER_ID), V2)
    expect(control.engineEnabled).toBe(false)
    expect(control.notifications).toEqual([])
  })

  it('serves nothing but stays on the engine when globally silenced', async () => {
    const t = build({ engineEnabled: true, globalEnabled: false }, [
      activeRecord(),
    ])

    const feed = await t.service.getFeed(user(), V2)

    // Distinct from the rollback: the dashboard must not fall back to its own
    // banners here, because silence was the instruction.
    expect(feed.engineEnabled).toBe(true)
    expect(feed.notifications).toEqual([])
    expect(t.notificationModel.find).not.toHaveBeenCalled()
  })

  it('serves a finished, ranked list', async () => {
    const t = build({ engineEnabled: true }, [activeRecord()])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.notifications).toHaveLength(1)
    expect(feed.notifications[0]).toMatchObject({
      key: 'upgrade-to-pro',
      rank: 1,
      variantId: 'v1',
      title: 'Go Pro',
      dismissible: true,
    })
    expect(feed.settings).toEqual({ maxTilesAtOnce: 2, maxModalsPerLoad: 1 })
  })

  it('asks the loader only for the attributes some audience mentions', async () => {
    const t = build({ engineEnabled: true }, [
      activeRecord({
        audience: {
          all: [
            { attr: 'subscription.planName', op: 'eq', value: 'free' },
            { attr: 'user.accountAgeDays', op: 'gte', value: 30 },
          ],
        },
      }),
    ])

    await t.service.getFeed(user(), V2)

    const referenced = [...t.contextLoader.build.mock.calls[0][0].referenced]
    expect(referenced.sort()).toEqual(
      ['subscription.planName', 'user.accountAgeDays'].sort(),
    )
    // Nothing referenced usage, so the loader must not be told to count messages.
    expect(referenced).not.toContain('usage.monthlyPercent')
  })

  it('caches the candidate list but not across a manual clear', async () => {
    const t = build({ engineEnabled: true }, [activeRecord()])

    await t.service.getFeed(user(), V2)
    await t.service.getFeed(user(), V2)
    expect(candidateQueries(t.notificationModel)).toHaveLength(1)
    expect(t.metrics.recordCandidateCache.mock.calls).toEqual([[false], [true]])

    t.service.clearCandidateCache()
    await t.service.getFeed(user(), V2)
    expect(candidateQueries(t.notificationModel)).toHaveLength(2)
  })

  it('creates the settings document with the engine off when none exists', async () => {
    const t = build()
    t.settingsModel.findOne.mockResolvedValueOnce(null)

    await t.service.getSettings()

    expect(t.settingsModel.findOneAndUpdate).toHaveBeenCalledWith(
      { scope: 'default' },
      { $setOnInsert: { scope: 'default', engineEnabled: false } },
      expect.objectContaining({ upsert: true }),
    )
  })
})

describe('NotificationsService feed dismissal migrations', () => {
  const MIGRATED_ID = new Types.ObjectId('507f1f77bcf86cd7994390bb')

  const withMigrations = (migrationRecords: any[]) => {
    const t = build({ engineEnabled: true }, [activeRecord()])
    t.notificationModel.find.mockImplementation((filter: any) =>
      chain(filter?.status === 'active' ? [activeRecord()] : migrationRecords),
    )
    return t
  }

  it('lists every non-archived record that has a legacy key, served or not', async () => {
    const t = withMigrations([
      { _id: NOTIFICATION_ID, legacyDismissalKey: 'discord_banner_dismissed' },
      { _id: MIGRATED_ID, legacyDismissalKey: 'survey_modal_has_submitted' },
    ])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.dismissalMigrations).toEqual([
      {
        storageKey: 'discord_banner_dismissed',
        notificationId: String(NOTIFICATION_ID),
      },
      {
        storageKey: 'survey_modal_has_submitted',
        notificationId: String(MIGRATED_ID),
      },
    ])
    const migrationQuery = t.notificationModel.find.mock.calls.find(
      ([filter]: any[]) => filter?.status !== 'active',
    )[0]
    // Drafts and paused records are included, archived ones are not.
    expect(migrationQuery).toEqual({
      status: { $ne: 'archived' },
      $or: [
        { legacyDismissalKey: { $exists: true, $nin: [null, ''] } },
        { 'legacyDismissalKeys.0': { $exists: true } },
      ],
      'dismiss.enabled': true,
    })
  })

  it('lists only dismissible records, so every carry-over post can succeed', async () => {
    const t = withMigrations([])

    await t.service.getFeed(user(), V2)

    const migrationQuery = t.notificationModel.find.mock.calls.find(
      ([filter]: any[]) => filter?.status !== 'active',
    )[0]
    expect(migrationQuery['dismiss.enabled']).toBe(true)
  })

  it('caches the migration list like the candidates', async () => {
    const t = withMigrations([
      { _id: MIGRATED_ID, legacyDismissalKey: 'discord_banner_dismissed' },
    ])

    await t.service.getFeed(user(), V2)
    await t.service.getFeed(user(), V2)

    expect(t.notificationModel.find).toHaveBeenCalledTimes(2)
  })

  it('omits the list when the engine is off', async () => {
    const t = build({ engineEnabled: false }, [activeRecord()])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.dismissalMigrations).toBeUndefined()
  })

  it('still lists migrations when there is nothing active to serve', async () => {
    const t = build({ engineEnabled: true }, [])
    t.notificationModel.find.mockImplementation((filter: any) =>
      chain(
        filter?.status === 'active'
          ? []
          : [
              {
                _id: MIGRATED_ID,
                legacyDismissalKey: 'discord_banner_dismissed',
              },
            ],
      ),
    )

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.notifications).toEqual([])
    expect(feed.dismissalMigrations).toEqual([
      {
        storageKey: 'discord_banner_dismissed',
        notificationId: String(MIGRATED_ID),
      },
    ])
  })
})

describe('NotificationsService feed metrics', () => {
  it('records the engine-off outcome', async () => {
    const t = build({ engineEnabled: false })

    await t.service.getFeed(user(), V2)

    expect(t.metrics.recordFeed).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'engine_off' }),
    )
  })

  it('records served and filtered records for a served feed', async () => {
    const t = build({ engineEnabled: true }, [activeRecord()])

    await t.service.getFeed(user(), V2)

    const input = t.metrics.recordFeed.mock.calls[0][0]
    expect(input.outcome).toBe('served')
    expect(input.served.map((n: any) => n.id)).toEqual([
      String(NOTIFICATION_ID),
    ])
    expect(Array.isArray(input.filtered)).toBe(true)
    expect(typeof input.latencyMs).toBe('number')
  })

  it('records a zero-served outcome when the rules hold everything back', async () => {
    const t = build({ engineEnabled: true }, [
      activeRecord({ dismiss: { enabled: true, mode: 'permanent' } }),
    ])
    t.stateModel.find.mockImplementation(() =>
      chain([{ notification: NOTIFICATION_ID, dismissedAt: new Date() }]),
    )

    await t.service.getFeed(user(), V2)

    expect(t.metrics.recordFeed.mock.calls[0][0].outcome).toBe('zero_served')
  })

  describe('when a read fails', () => {
    const OPEN_ID = new Types.ObjectId('507f1f77bcf86cd7994390bb')
    const CLOSABLE_ID = new Types.ObjectId('507f1f77bcf86cd7994390cc')
    const setup = () => {
      const closable = { dismiss: { enabled: true, mode: 'permanent' } }
      const t = build({ engineEnabled: true }, [
        activeRecord({ key: 'past-due', dismiss: null }),
        activeRecord({ _id: OPEN_ID, key: 'on-screen', ...closable }),
        activeRecord({ _id: CLOSABLE_ID, key: 'closable', ...closable }),
      ])
      jest
        .spyOn((t.service as any).logger, 'error')
        .mockImplementation(() => undefined)
      const keys = async () =>
        (
          await t.service.getFeed(user(), {
            ...V2,
            showing: [String(OPEN_ID)],
          })
        ).notifications.map((notice) => notice.key)
      const uncertain = async () =>
        (
          await t.service.getFeed(user(), {
            ...V2,
            showing: [String(OPEN_ID)],
          })
        ).uncertain
      const failed = () =>
        t.metrics.recordFeed.mock.calls.at(-1)[0].failedLookups
      return { ...t, keys, uncertain, failed }
    }

    it('serves what no close can hide, and what is on screen', async () => {
      const t = setup()
      t.stateModel.find.mockImplementation(() => {
        throw new Error('db down')
      })

      expect((await t.keys()).sort()).toEqual(['on-screen', 'past-due'])
      expect(await t.uncertain()).toEqual([String(CLOSABLE_ID)])
      expect(t.failed()).toEqual(['states'])
      expect(t.metrics.recordFeedError).not.toHaveBeenCalled()
    })

    it.each([
      ['usage', 'usage.limitReached', 'stats.hasOutdatedApp'],
      ['devices', 'stats.hasOutdatedApp', 'usage.limitReached'],
    ])(
      'names the notice that a failed %s lookup left out',
      async (name, unread, known) => {
        const t = build({ engineEnabled: true }, [
          activeRecord({ key: 'past-due', dismiss: null }),
          activeRecord({
            _id: OPEN_ID,
            key: 'needs-it',
            audience: { attr: unread, op: 'eq', value: true },
          }),
          activeRecord({
            _id: CLOSABLE_ID,
            key: 'does-not-match',
            audience: { attr: known, op: 'eq', value: true },
          }),
        ])
        t.contextLoader.build.mockResolvedValue({
          context: { [unread]: UNKNOWN_FACT, [known]: false },
          values: {},
          failed: [name],
          failedValues: [],
        })

        const feed = await t.service.getFeed(user(), V2)

        expect(feed.notifications.map((n) => n.key)).toEqual(['past-due'])
        expect(feed.uncertain).toEqual([String(OPEN_ID)])
        expect(t.metrics.recordFeed.mock.calls[0][0].failedLookups).toEqual([
          name,
        ])
      },
    )

    it('names a notice whose text needs a value that could not be read', async () => {
      const t = build({ engineEnabled: true }, [
        activeRecord({
          variants: [{ id: 'v1', title: '{{usage.used}} used', weight: 1 }],
        }),
      ])
      t.contextLoader.build.mockResolvedValue({
        context: {},
        values: {},
        failed: ['usage'],
        failedValues: ['usage.used'],
      })

      const feed = await t.service.getFeed(user(), V2)
      expect(feed.notifications).toEqual([])
      expect(feed.uncertain).toEqual([String(NOTIFICATION_ID)])
    })

    it('has no uncertain field when everything works', async () => {
      const t = setup()
      expect(await t.service.getFeed(user(), V2)).not.toHaveProperty(
        'uncertain',
      )
    })

    it('counts the failed lookups of the account', async () => {
      const t = setup()
      t.contextLoader.build.mockResolvedValue({
        context: {},
        values: {},
        failed: ['devices'],
      })

      expect(await t.keys()).toHaveLength(3)
      expect(t.failed()).toEqual(['devices'])
    })

    describe('when the keys of the old browser marks cannot be read', () => {
      const withMark = () => {
        const t = setup()
        t.notificationModel.find.mockImplementation((filter: any) => {
          if (filter.$or) throw new Error('db down')
          return chain([
            activeRecord({ key: 'no-mark' }),
            activeRecord({
              _id: OPEN_ID,
              key: 'on-screen',
              legacyDismissalKey: 'old_a',
            }),
            activeRecord({
              _id: CLOSABLE_ID,
              key: 'marked',
              legacyDismissalKeys: ['old_b'],
            }),
          ])
        })
        return t
      }

      it('holds back a notice that may be closed in the browser', async () => {
        const t = withMark()

        expect((await t.keys()).sort()).toEqual(['no-mark', 'on-screen'])
        expect(await t.uncertain()).toEqual([String(CLOSABLE_ID)])
        expect(t.failed()).toEqual(['migrations'])
      })

      it('uses the last list when there is one', async () => {
        const t = withMark()
        const migrations = [
          { storageKey: 'old_a', notificationId: String(OPEN_ID) },
          { storageKey: 'old_b', notificationId: String(CLOSABLE_ID) },
        ]
        ;(t.service as any).migrationCache = { loadedAt: 0, migrations }

        const feed = await t.service.getFeed(user(), V2)

        expect(feed.notifications).toHaveLength(3)
        expect(feed.dismissalMigrations).toEqual(migrations)
        expect(t.failed()).toEqual(['migrations'])
      })
    })

    it('serves the last known notifications', async () => {
      const t = setup()
      expect(await t.keys()).toHaveLength(3)

      ;(t.service as any).candidateCache.loadedAt = 0
      ;(t.service as any).migrationCache.loadedAt = 0
      t.notificationModel.find.mockImplementation(() => {
        throw new Error('db down')
      })

      expect(await t.keys()).toHaveLength(3)
      expect(t.failed().sort()).toEqual(['candidates', 'migrations'])
    })

    it('counts the failure also when the last list is empty', async () => {
      const t = build({ engineEnabled: true }, [])
      jest
        .spyOn((t.service as any).logger, 'error')
        .mockImplementation(() => undefined)
      await t.service.getFeed(user(), V2)
      ;(t.service as any).candidateCache.loadedAt = 0
      t.notificationModel.find.mockImplementation(() => {
        throw new Error('db down')
      })

      await t.service.getFeed(user(), V2)

      const last = t.metrics.recordFeed.mock.calls.at(-1)[0]
      expect(last.outcome).toBe('no_candidates')
      expect(last.failedLookups).toEqual(['candidates'])
    })
  })

  it('serves the bar of a group while pop-ups are off', async () => {
    const t = build({ engineEnabled: true, maxModalsPerLoad: 0 }, [
      activeRecord({ key: 'pop-up', placement: 'modal', priority: 9, group: 'g' }),
      activeRecord({ key: 'bar', group: 'g' }),
    ])

    const feed = await t.service.getFeed(user(), V2)
    expect(feed.notifications.map((notice) => notice.key)).toEqual(['bar'])
  })

  it('counts and logs a failed feed, then rethrows', async () => {
    const t = build({ engineEnabled: true }, [activeRecord()])
    t.contextLoader.build.mockRejectedValue(new Error('boom'))
    const logged = jest
      .spyOn((t.service as any).logger, 'error')
      .mockImplementation(() => undefined)

    await expect(t.service.getFeed(user(), V2)).rejects.toThrow('boom')

    expect(t.metrics.recordFeedError).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith(
      `Notification feed failed for ${USER_ID}: boom`,
    )
  })
})

describe('NotificationsService.recordEvents', () => {
  const knownRecord = { _id: NOTIFICATION_ID }

  const withKnown = (
    records: any[] = [activeRecord()],
    dismiss: any = { enabled: true, mode: 'permanent' },
  ) => {
    const t = build({ engineEnabled: true }, records)
    t.notificationModel.find.mockImplementation(() =>
      chain([{ ...knownRecord, dismiss, variants: [{ id: 'v1' }] }]),
    )
    return t
  }

  it('accepts nothing when given nothing', async () => {
    const t = withKnown()
    expect(await t.service.recordEvents(user(), [])).toEqual({ recorded: 0 })
    expect(t.stateModel.bulkWrite).not.toHaveBeenCalled()
  })

  it('refuses an oversized batch', async () => {
    const t = withKnown()
    const events = Array.from({ length: 21 }, () => ({
      notificationId: String(NOTIFICATION_ID),
      type: 'impression' as const,
    }))
    await expect(t.service.recordEvents(user(), events)).rejects.toThrow(
      BadRequestException,
    )
  })

  it('counts metrics only after the account state is saved', async () => {
    const t = withKnown()
    t.stateModel.bulkWrite.mockRejectedValueOnce(new Error('write failed'))

    await expect(
      t.service.recordEvents(user(), [
        { notificationId: String(NOTIFICATION_ID), type: 'impression' },
        { notificationId: String(NOTIFICATION_ID), type: 'click' },
      ]),
    ).rejects.toThrow('write failed')

    expect(t.metrics.recordEvent).not.toHaveBeenCalled()
  })

  it('records an impression against the account and the record', async () => {
    const t = withKnown()

    const result = await t.service.recordEvents(user(), [
      {
        notificationId: String(NOTIFICATION_ID),
        type: 'impression',
        variantId: 'v1',
      },
    ])

    expect(result).toEqual({ recorded: 1 })

    const stateOp = t.stateModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(stateOp.upsert).toBe(true)
    expect(stateOp.update.$set.lastSeenAt).toBeInstanceOf(Date)
    expect(stateOp.update.$set.lastVariantId).toBe('v1')
    expect(stateOp.update.$setOnInsert.firstSeenAt).toBeInstanceOf(Date)

    const statsOp = t.notificationModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(statsOp.update.$inc).toEqual({
      'stats.impressions': 1,
      'stats.byVariant.v1.impressions': 1,
    })
    expect(t.metrics.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationId: String(NOTIFICATION_ID),
        type: 'impression',
      }),
    )
  })

  it('collapses repeat events for one record into a single write', async () => {
    const t = withKnown()

    await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'impression' },
      { notificationId: String(NOTIFICATION_ID), type: 'click' },
    ])

    expect(t.stateModel.bulkWrite.mock.calls[0][0]).toHaveLength(1)
    const statsOp = t.notificationModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(statsOp.update.$inc['stats.impressions']).toBe(1)
    expect(statsOp.update.$inc['stats.clicks']).toBe(1)
  })

  it('ignores events for records that do not exist', async () => {
    const t = withKnown()
    t.notificationModel.find.mockImplementation(() => chain([]))

    const result = await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'impression' },
    ])

    expect(result).toEqual({ recorded: 0 })
    expect(t.stateModel.bulkWrite).not.toHaveBeenCalled()
  })

  it('skips malformed ids and unknown types without failing the batch', async () => {
    const t = withKnown()

    const result = await t.service.recordEvents(user(), [
      { notificationId: 'not-an-id', type: 'impression' },
      { notificationId: String(NOTIFICATION_ID), type: 'nonsense' as any },
      { notificationId: String(NOTIFICATION_ID), type: 'impression' },
    ])

    expect(result).toEqual({ recorded: 1 })
  })

  it('records a dismissal event for a record that allows dismissing', async () => {
    const t = withKnown()

    await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'dismiss' },
    ])

    const stateOp = t.stateModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(stateOp.update.$set.dismissedAt).toBeInstanceOf(Date)
  })

  it('ignores a dismissal event for a record that cannot be dismissed', async () => {
    const t = withKnown([activeRecord()], { enabled: false })

    const result = await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'dismiss' },
    ])

    // Otherwise one request could permanently hide an operational alert: the
    // ranker treats dismissedAt in permanent mode as cleared for good, so a
    // past-due or verification warning would never be shown again.
    expect(result).toEqual({ recorded: 0 })
    expect(t.stateModel.bulkWrite).not.toHaveBeenCalled()
    expect(t.notificationModel.bulkWrite).not.toHaveBeenCalled()
  })

  it('still records an impression for a record that cannot be dismissed', async () => {
    const t = withKnown([activeRecord()], { enabled: false })

    const result = await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'impression' },
    ])

    expect(result).toEqual({ recorded: 1 })
  })

  it('snoozes a dismissal event on a snooze-mode record, not just stamps it', async () => {
    const t = withKnown([activeRecord()], {
      enabled: true,
      mode: 'snooze',
      snoozeHours: 24,
    })

    await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'dismiss' },
    ])

    const update = t.stateModel.bulkWrite.mock.calls[0][0][0].updateOne.update
    // The ranker reads snoozedUntil for this mode, so stamping only dismissedAt
    // would record a dismissal that hid nothing. This is the path the legacy
    // migration uses.
    expect(update.$set.dismissedAt).toBeInstanceOf(Date)
    expect(update.$set.snoozedUntil).toBeInstanceOf(Date)
    expect(update.$set.snoozedUntil.getTime()).toBeGreaterThan(Date.now())
  })

  it('leaves no snooze on a permanent record', async () => {
    const t = withKnown()

    await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'dismiss' },
    ])

    const update = t.stateModel.bulkWrite.mock.calls[0][0][0].updateOne.update
    expect(update.$set.snoozedUntil).toBeUndefined()
  })

  it('refuses to build an update path out of an unsafe variant id', async () => {
    const t = withKnown()

    await t.service.recordEvents(user(), [
      {
        notificationId: String(NOTIFICATION_ID),
        type: 'impression',
        // A dotted or dollar-prefixed id would otherwise rewrite an unintended
        // part of the document.
        variantId: 'a.b.$set',
      },
    ])

    const statsOp = t.notificationModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(Object.keys(statsOp.update.$inc)).toEqual(['stats.impressions'])
  })

  it('counts an event with a made-up variant but writes no key for it', async () => {
    const t = withKnown()
    const event = {
      notificationId: String(NOTIFICATION_ID),
      variantId: 'made-up',
    }

    const result = await t.service.recordEvents(user(), [
      { ...event, type: 'impression' },
      { ...event, type: 'click' },
      { ...event, type: 'dismiss' },
      { ...event, type: 'click', variantId: 'v1' },
    ])

    expect(result).toEqual({ recorded: 4 })
    const statsOp = t.notificationModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(statsOp.update.$inc).toEqual({
      'stats.impressions': 1,
      'stats.clicks': 2,
      'stats.dismisses': 1,
      'stats.byVariant.v1.clicks': 1,
    })
    const stateOp = t.stateModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(stateOp.update.$set).not.toHaveProperty('lastVariantId')
    // The variants come with the one read that was already there.
    expect(t.notificationModel.find).toHaveBeenCalledTimes(1)
    expect(
      t.notificationModel.find.mock.results[0].value.select,
    ).toHaveBeenCalledWith('_id dismiss variants.id')
  })

  it('accepts no variant on a record that has none', async () => {
    const t = withKnown()
    t.notificationModel.find.mockImplementation(() => chain([knownRecord]))

    await t.service.recordEvents(user(), [
      {
        notificationId: String(NOTIFICATION_ID),
        type: 'impression',
        variantId: 'v1',
      },
    ])

    const statsOp = t.notificationModel.bulkWrite.mock.calls[0][0][0].updateOne
    expect(statsOp.update.$inc).toEqual({ 'stats.impressions': 1 })
  })
})

describe('NotificationsService.dismiss', () => {
  it('rejects an unknown id', async () => {
    const t = build()
    await expect(t.service.dismiss(user(), 'nope')).rejects.toThrow(
      BadRequestException,
    )
  })

  it('refuses a record that is not dismissible', async () => {
    const t = build({}, [activeRecord({ dismiss: { enabled: false } })])
    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID)),
    ).rejects.toThrow('cannot be dismissed')
  })

  it('records a permanent dismissal', async () => {
    const t = build({}, [
      activeRecord({ dismiss: { enabled: true, mode: 'permanent' } }),
    ])

    await t.service.dismiss(user(), String(NOTIFICATION_ID))

    const update = t.stateModel.updateOne.mock.calls[0][1]
    expect(update.$set.dismissedAt).toBeInstanceOf(Date)
    expect(update.$set.snoozedUntil).toBeUndefined()
    expect(t.notificationModel.updateOne).toHaveBeenCalledWith(
      { _id: String(NOTIFICATION_ID) },
      { $inc: { 'stats.dismisses': 1 } },
    )
  })

  it('sets a snooze window when the record snoozes', async () => {
    const t = build({}, [
      activeRecord({ dismiss: { enabled: true, mode: 'snooze', snoozeHours: 6 } }),
    ])

    await t.service.dismiss(user(), String(NOTIFICATION_ID))

    const update = t.stateModel.updateOne.mock.calls[0][1]
    expect(update.$set.snoozedUntil).toBeInstanceOf(Date)
    expect(update.$set.snoozedUntil.getTime()).toBeGreaterThan(Date.now())
    // A normal dismissal replaces the snooze; only a carry-over keeps the later.
    expect(update.$max).toBeUndefined()
  })

  it('reads the hours from the record, not from the caller', async () => {
    const t = build({}, [
      activeRecord({ dismiss: { enabled: true, mode: 'snooze', snoozeHours: 6 } }),
    ])

    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      snoozeHours: 8760,
    })

    const { snoozedUntil } = t.stateModel.updateOne.mock.calls[0][1].$set
    expect((snoozedUntil.getTime() - Date.now()) / 3_600_000).toBeCloseTo(6, 1)
  })

  it('refuses a close that has no time to come back', async () => {
    const t = build({}, [
      activeRecord({ dismiss: { enabled: true, mode: 'snooze' } }),
    ])

    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID)),
    ).rejects.toThrow('no time to come back')
    expect(t.stateModel.updateOne).not.toHaveBeenCalled()
  })

  it('counts a normal dismissal in stats.dismisses and the daily metrics', async () => {
    const t = build({}, [activeRecord()])

    await t.service.dismiss(user(), String(NOTIFICATION_ID))

    expect(t.metrics.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationId: String(NOTIFICATION_ID),
        type: 'dismiss',
        migrated: false,
      }),
    )
  })

  it('keeps a client snooze on a permanent record permanent when not migrating', async () => {
    const t = build({}, [
      activeRecord({ dismiss: { enabled: true, mode: 'permanent' } }),
    ])

    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      snoozeHours: 48,
    })

    const update = t.stateModel.updateOne.mock.calls[0][1]
    expect(update.$set.snoozedUntil).toBeUndefined()
  })
})

describe('NotificationsService.dismiss for a migration', () => {
  const HOUR = 60 * 60 * 1000

  const legacyRecord = (over: Record<string, any> = {}) =>
    activeRecord({ legacyDismissalKey: 'discord_banner_dismissed', ...over })

  it('counts it in stats.migratedDismisses, not stats.dismisses', async () => {
    const t = build({}, [legacyRecord()])

    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 8760,
    })

    expect(t.notificationModel.updateOne).toHaveBeenCalledWith(
      { _id: String(NOTIFICATION_ID) },
      { $inc: { 'stats.migratedDismisses': 1 } },
    )
    expect(t.metrics.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationId: String(NOTIFICATION_ID),
        type: 'dismiss',
        migrated: true,
      }),
    )
  })

  it('keeps a permanent record permanent', async () => {
    const t = build({}, [
      legacyRecord({ dismiss: { enabled: true, mode: 'permanent' } }),
    ])

    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 8760,
    })

    const update = t.stateModel.updateOne.mock.calls[0][1]
    expect(update.$set.dismissedAt).toBeInstanceOf(Date)
    expect(update.$set.snoozedUntil).toBeUndefined()
    expect(update.$max).toBeUndefined()
  })

  it('honours the client hours over a shorter record snooze', async () => {
    const t = build({}, [
      legacyRecord({
        dismiss: { enabled: true, mode: 'snooze', snoozeHours: 6 },
      }),
    ])

    const before = Date.now()
    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 72,
    })

    const update = t.stateModel.updateOne.mock.calls[0][1]
    const hours = (update.$max.snoozedUntil.getTime() - before) / HOUR
    expect(hours).toBeGreaterThanOrEqual(72)
    expect(hours).toBeLessThan(72.1)
  })

  it('still clamps the client hours to one hour and one year', async () => {
    const t = build({}, [
      legacyRecord({ dismiss: { enabled: true, mode: 'snooze' } }),
    ])

    const before = Date.now()
    await t.service.dismiss(
      user(),
      String(NOTIFICATION_ID),
      { source: 'migration', snoozeHours: 10_000_000 },
    )
    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 0.01,
    })

    const long = t.stateModel.updateOne.mock.calls[0][1].$max.snoozedUntil
    const short = t.stateModel.updateOne.mock.calls[1][1].$max.snoozedUntil
    expect((long.getTime() - before) / HOUR).toBeLessThan(24 * 365 + 0.1)
    expect((short.getTime() - before) / HOUR).toBeGreaterThanOrEqual(1)
    expect((short.getTime() - before) / HOUR).toBeLessThan(1.1)
  })

  it('closes a record for good when the browser stored no time', async () => {
    const t = build({}, [
      legacyRecord({
        dismiss: { enabled: true, mode: 'snooze', snoozeHours: 1 },
      }),
    ])

    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
    })

    const { $set, $max } = t.stateModel.updateOne.mock.calls[0][1]
    expect($set).toEqual({
      dismissedAt: expect.any(Date),
      doneAt: expect.any(Date),
    })
    expect($max).toBeUndefined()
  })

  it('accepts a draft or paused record', async () => {
    for (const status of ['draft', 'paused']) {
      const t = build({}, [legacyRecord({ status })])
      await expect(
        t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 8760,
    }),
      ).resolves.toEqual({ success: true })
    }
  })

  it('refuses an archived record', async () => {
    const t = build({}, [legacyRecord({ status: 'archived' })])

    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 8760,
    }),
    ).rejects.toThrow(BadRequestException)
    expect(t.stateModel.updateOne).not.toHaveBeenCalled()
  })

  it('refuses a record that is not dismissible', async () => {
    const t = build({}, [legacyRecord({ dismiss: { enabled: false } })])

    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 8760,
    }),
    ).rejects.toThrow('cannot be dismissed')
  })

  it('refuses a record that replaces no stored dismissal', async () => {
    const t = build({}, [activeRecord()])

    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 8760,
    }),
    ).rejects.toThrow(BadRequestException)
    expect(t.stateModel.updateOne).not.toHaveBeenCalled()
    expect(t.notificationModel.updateOne).not.toHaveBeenCalled()
  })

  it('still allows a normal dismissal of a record with no legacy key', async () => {
    const t = build({}, [activeRecord()])

    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID)),
    ).resolves.toEqual({ success: true })
  })

  it('keeps the later of the stored and the carried-over snooze', async () => {
    const t = build({}, [
      legacyRecord({ dismiss: { enabled: true, mode: 'snooze' } }),
    ])

    await t.service.dismiss(user(), String(NOTIFICATION_ID), {
      source: 'migration',
      snoozeHours: 5,
    })

    const update = t.stateModel.updateOne.mock.calls[0][1]
    // $max leaves a longer existing snooze alone and sets one when absent.
    expect(update.$max.snoozedUntil).toBeInstanceOf(Date)
    expect(update.$set.snoozedUntil).toBeUndefined()
    expect(update.$set.dismissedAt).toBeInstanceOf(Date)
  })
})

// Keeps rows the way the unique index and an atomic update do.
const fakeStates = () => {
  const rows = new Map<string, any>()
  const keyOf = (filter: any) => `${filter.user}:${filter.notification}`
  const write = async (filter: any, update: any, options: any = {}) => {
    await new Promise((resolve) => setImmediate(resolve))
    let row = rows.get(keyOf(filter))
    if (!row && !options.upsert) return { modifiedCount: 0 }
    if (row && filter.countedDay && row.countedDay === filter.countedDay.$ne) {
      return { modifiedCount: 0 }
    }
    if (!row) {
      row = { ...update.$setOnInsert }
      rows.set(keyOf(filter), row)
    }
    Object.assign(row, update.$set)
    for (const [field, by] of Object.entries(update.$inc ?? {})) {
      row[field] = (row[field] ?? 0) + (by as number)
    }
    return { modifiedCount: 1 }
  }
  const model: any = {
    updateOne: jest.fn().mockImplementation(write),
    bulkWrite: jest.fn().mockImplementation(async (ops: any[]) => {
      for (const { updateOne: op } of ops) {
        await write(op.filter, op.update, { upsert: op.upsert })
      }
    }),
    find: jest.fn().mockImplementation(() => chain([...rows.values()])),
  }
  return { model, rows }
}

const withStates = (record: Record<string, any>) => {
  const t = build({ engineEnabled: true }, [activeRecord(record)])
  const { model, rows } = fakeStates()
  const service = new NotificationsService(
    t.notificationModel,
    model,
    t.settingsModel,
    t.contextLoader,
    t.metrics,
  )
  const shown = async (request = {}) => {
    const feed = await service.getFeed(user(), { ...V2, ...request })
    return feed.notifications.map((n) => n.key)
  }
  const row = () => rows.get(`${USER_ID}:${NOTIFICATION_ID}`)
  return { ...t, service, stateModel: model, rows, row, shown }
}

describe('NotificationsService and who gets the new system', () => {
  const engineOn = async (settings: Record<string, any>, request: any = V2) => {
    const t = build(settings, [activeRecord()])
    const feed = await t.service.getFeed(user(), request)
    return feed.engineEnabled
  }

  // Version 1 dashboards send no version, or today's query without one.
  it.each([[undefined], [{}], [{ version: 1 }]])(
    'is off for a dashboard that sends %p, whatever the settings',
    async (request) => {
      const settings = {
        engineEnabled: true,
        engineEnabledForUserIds: [String(USER_ID)],
        rollout: { percent: 100 },
      }
      const t = build(settings, [activeRecord()])

      expect(await t.service.getFeed(user(), request as any)).toEqual({
        engineEnabled: false,
        settings: null,
        notifications: [],
      })
      expect(t.notificationModel.find).not.toHaveBeenCalled()
    },
  )

  // USER_ID is in bucket 97 and OTHER_USER_ID in bucket 79.
  it('is on below the percent only', async () => {
    expect(await engineOn({ rollout: { percent: 97 } })).toBe(false)
    expect(await engineOn({ rollout: { percent: 98 } })).toBe(true)
  })

  it('is off on a fresh install', async () => {
    expect(await engineOn({})).toBe(false)
  })

  it('does no work for the old group of a rollout', async () => {
    const t = build({ rollout: { percent: 50 } }, [activeRecord()])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.notifications).toEqual([])
    expect(feed.settings).toBeNull()
    expect(t.contextLoader.build).not.toHaveBeenCalled()
  })

  it('follows the off button at the next request', async () => {
    const t = build({ engineEnabled: true }, [activeRecord()])
    expect((await t.service.getFeed(user(), V2)).engineEnabled).toBe(true)

    t.settings.engineEnabled = false
    t.settings.engineEnabledForUserIds = []
    expect(await t.service.getFeed(user(), V2)).toEqual({
      engineEnabled: false,
      settings: null,
      notifications: [],
    })
  })
})

describe('NotificationsService feed request', () => {
  it('passes the needs of every active record to the loader', async () => {
    const t = build({ engineEnabled: true }, [
      activeRecord({
        audience: { attr: 'usage.limitReached', op: 'eq', value: true },
        variants: [
          {
            id: 'v1',
            title: '{{usage.used}}',
            when: { attr: 'promo.proActive', op: 'eq', value: true },
          },
        ],
      }),
    ])

    await t.service.getFeed(user(), V2)

    const input = t.contextLoader.build.mock.calls[0][0]
    expect([...input.referenced].sort()).toEqual([
      'promo.proActive',
      'usage.limitReached',
    ])
    expect([...input.values]).toEqual(['usage.used'])
  })

  it('keeps the copy of one page load', async () => {
    const t = build({ engineEnabled: true }, [
      activeRecord({
        variants: ['a', 'b', 'c', 'd'].map((id) => ({ id, title: id })),
      }),
    ])
    const pick = async (load: string) =>
      (await t.service.getFeed(user(), { ...V2, load })).notifications[0]
        .variantId

    const first = await pick('load-1')
    expect(await pick('load-1')).toBe(first)
    const seen = new Set<string>()
    for (let i = 0; i < 30; i += 1) seen.add(await pick(`load-${i}`))
    expect(seen.size).toBeGreaterThan(1)
  })

  it('serves the look of a record and at most one pop-up', async () => {
    const t = build({ engineEnabled: true, maxModalsPerLoad: 3 }, [
      activeRecord({ icon: 'mail', size: 'regular', sticky: true }),
    ])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.notifications[0]).toMatchObject({
      icon: 'mail',
      size: 'regular',
      sticky: true,
    })
    expect(feed.settings.maxModalsPerLoad).toBe(1)
  })

  it('leaves the limits to the dashboard', async () => {
    const OTHER_ID = new Types.ObjectId('507f1f77bcf86cd7994390bb')
    const t = build({ engineEnabled: true, maxTilesAtOnce: 1 }, [
      activeRecord({ priority: 2, pages: ['/dashboard/messaging/*'] }),
      activeRecord({ _id: OTHER_ID, key: 'other', showAfterSeconds: 5 }),
    ])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.settings.maxTilesAtOnce).toBe(1)
    expect(feed.notifications).toMatchObject([
      { pages: ['/dashboard/messaging/*'] },
      { key: 'other', showAfterSeconds: 5 },
    ])
  })

  it('knows the closed notices that are not active now', async () => {
    const CLOSED_ID = new Types.ObjectId('507f1f77bcf86cd7994390cc')
    const t = build({ engineEnabled: true }, [])
    const record = activeRecord({
      key: 'join-community-modal',
      audience: { attr: 'notices.dismissed', op: 'contains', value: 'join-discord' },
    })
    t.notificationModel.find.mockImplementation((filter: any) =>
      chain(
        filter?.status === 'active'
          ? [record]
          : filter?._id
            ? [{ _id: CLOSED_ID, key: 'join-discord' }]
            : [],
      ),
    )
    t.stateModel.find.mockImplementation(() =>
      chain([{ notification: CLOSED_ID, dismissedAt: new Date() }]),
    )

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.notifications.map((n) => n.key)).toEqual([
      'join-community-modal',
    ])
    expect(t.stateModel.find).toHaveBeenCalledWith({ user: USER_ID })
  })

  it('gives one carry-over entry per key', async () => {
    const OTHER_ID = new Types.ObjectId('507f1f77bcf86cd7994390bb')
    const t = build({ engineEnabled: true }, [])
    t.notificationModel.find.mockImplementation((filter: any) =>
      chain(
        filter?.status === 'active'
          ? []
          : [
              {
                _id: NOTIFICATION_ID,
                legacyDismissalKey: 'key_a',
                legacyDismissalKeys: ['key_a', 'key_b'],
              },
              { _id: OTHER_ID, legacyDismissalKeys: ['key_b', ''] },
            ],
      ),
    )

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.dismissalMigrations).toEqual([
      { storageKey: 'key_a', notificationId: String(NOTIFICATION_ID) },
      { storageKey: 'key_b', notificationId: String(NOTIFICATION_ID) },
      { storageKey: 'key_b', notificationId: String(OTHER_ID) },
    ])
  })
})

describe('NotificationsService default notifications', () => {
  const withCollection = () => {
    const t = build()
    const rows = new Map<string, any>()
    /** Keys the database does not take now. */
    const refused = new Set<string>()
    t.notificationModel.exists = jest.fn(async (filter: any) => {
      if (filter._id.$in) {
        const ids = filter._id.$in.map(String)
        const found = [...rows.keys()].find((id) => ids.includes(id))
        return found ? { _id: found } : null
      }
      const defaults = filter._id.$nin.map(String)
      const other = [...rows.keys()].find((id) => !defaults.includes(id))
      return other ? { _id: other } : null
    })
    t.notificationModel.insertMany = jest.fn(async (records: any[]) => {
      const writeErrors: any[] = []
      for (const record of records) {
        const id = String(record._id)
        if (rows.has(id)) writeErrors.push({ code: 11000 })
        else if (refused.has(record.key)) writeErrors.push({ code: 50 })
        else rows.set(id, record)
      }
      if (writeErrors.length) throw { code: writeErrors[0].code, writeErrors }
    })
    t.settingsModel.updateOne = jest.fn(async (_filter: any, update: any) => {
      Object.assign(t.settings, update.$set)
    })
    // As the database does: a read gives a copy.
    t.settingsModel.findOne.mockImplementation(async () => ({ ...t.settings }))
    const error = jest.fn()
    ;(t.service as any).logger = { log: jest.fn(), error }
    return { ...t, rows, refused, error }
  }

  it('stores them all in an empty collection', async () => {
    const t = withCollection()

    await t.service.insertDefaultNotices()

    expect([...t.rows.values()].map((row) => row.key)).toEqual(
      DEFAULT_NOTICES.map((notice) => notice.key),
    )
    expect(t.settings.defaultNoticesAt).toBeInstanceOf(Date)
    expect(t.settings.engineEnabled).toBe(false)
  })

  it('does not bring them back after an operator deletes them', async () => {
    const t = withCollection()
    await t.service.insertDefaultNotices()
    t.rows.clear()

    await t.service.insertDefaultNotices()

    expect(t.rows.size).toBe(0)
  })

  it('adds nothing to a collection that has a record, also after it is empty', async () => {
    const t = withCollection()
    t.rows.set('own', { key: 'own' })

    await t.service.insertDefaultNotices()
    expect([...t.rows.keys()]).toEqual(['own'])

    t.rows.clear()
    await t.service.insertDefaultNotices()
    expect(t.rows.size).toBe(0)
    expect(t.notificationModel.insertMany).not.toHaveBeenCalled()
  })

  it('adds nothing when several processes start on a collection in use', async () => {
    const t = withCollection()
    t.rows.set('own', { key: 'own' })

    await Promise.all(
      Array.from({ length: 4 }, () => t.service.insertDefaultNotices()),
    )

    expect([...t.rows.keys()]).toEqual(['own'])
    expect(t.notificationModel.insertMany).not.toHaveBeenCalled()
    expect(t.settings.defaultNoticesAt).toBeInstanceOf(Date)
  })

  it('does not go on with a part once an operator added a record', async () => {
    const t = withCollection()
    t.refused.add(DEFAULT_NOTICES.at(-1).key)
    await t.service.insertDefaultNotices()
    t.refused.clear()
    t.rows.set('own', { key: 'own' })

    await t.service.insertDefaultNotices()

    expect(t.rows.size).toBe(DEFAULT_NOTICES.length)
    expect(t.notificationModel.insertMany).toHaveBeenCalledTimes(1)
    expect(t.settings.defaultNoticesAt).toBeInstanceOf(Date)
  })

  it('stores each one once when several processes start together', async () => {
    const t = withCollection()

    await Promise.all(
      Array.from({ length: 4 }, () => t.service.insertDefaultNotices()),
    )

    expect(t.notificationModel.insertMany).toHaveBeenCalledTimes(4)
    expect(t.rows.size).toBe(DEFAULT_NOTICES.length)
    expect(t.error).not.toHaveBeenCalled()
  })

  it('tries again at the next start after a failure', async () => {
    const t = withCollection()
    t.notificationModel.insertMany.mockRejectedValueOnce(new Error('db down'))

    await t.service.insertDefaultNotices()
    expect(t.settings.defaultNoticesAt).toBeUndefined()

    await t.service.insertDefaultNotices()
    expect(t.rows.size).toBe(DEFAULT_NOTICES.length)
  })

  it('goes on at the next start after it stored only some', async () => {
    const t = withCollection()
    const last = DEFAULT_NOTICES.at(-1).key
    t.refused.add(last)

    await t.service.insertDefaultNotices()
    expect(t.rows.size).toBe(DEFAULT_NOTICES.length - 1)
    expect(t.error).toHaveBeenCalledTimes(1)

    // Still not possible. The first error is now that a record is there already.
    await t.service.insertDefaultNotices()
    expect(t.settings.defaultNoticesAt).toBeUndefined()

    t.refused.clear()
    await t.service.insertDefaultNotices()
    expect(t.rows.size).toBe(DEFAULT_NOTICES.length)
    expect(t.settings.defaultNoticesAt).toBeInstanceOf(Date)
  })

  it('goes on when another process has just stored the first ones', async () => {
    const t = withCollection()
    t.refused.add(DEFAULT_NOTICES.at(-1).key)
    await t.service.insertDefaultNotices()
    t.refused.clear()

    await Promise.all([
      t.service.insertDefaultNotices(),
      t.service.insertDefaultNotices(),
    ])

    expect(t.rows.size).toBe(DEFAULT_NOTICES.length)
    expect(t.error).toHaveBeenCalledTimes(1)
  })

  describe('a notice added in a later version', () => {
    const ADDED = 'device-offline'
    // An install that stored the first version of the defaults
    const firstVersion = async () => {
      const t = withCollection()
      await t.service.insertDefaultNotices()
      for (const [id, row] of t.rows) if (row.key === ADDED) t.rows.delete(id)
      delete t.settings.defaultNoticesVersion
      return t
    }
    const keys = (t: any) => [...t.rows.values()].map((row: any) => row.key)

    it('a new install stores it with the rest and records the version', async () => {
      const t = withCollection()

      await t.service.insertDefaultNotices()

      expect(keys(t)).toContain(ADDED)
      expect(t.settings.defaultNoticesVersion).toBe(DEFAULT_NOTICES_VERSION)
    })

    it('reaches an install that stored the first version, once', async () => {
      const t = await firstVersion()
      expect(keys(t)).not.toContain(ADDED)
      // An operator edit stays
      const [firstId, first] = [...t.rows.entries()][0]
      t.rows.set(firstId, { ...first, priority: 1 })

      await t.service.insertDefaultNotices()

      expect(keys(t)).toContain(ADDED)
      expect(t.rows.get(firstId).priority).toBe(1)
      expect(t.settings.defaultNoticesVersion).toBe(DEFAULT_NOTICES_VERSION)

      // Deleted by an operator: it does not come back
      for (const [id, row] of t.rows) if (row.key === ADDED) t.rows.delete(id)
      await t.service.insertDefaultNotices()
      expect(keys(t)).not.toContain(ADDED)
    })

    it('does not bring back an older default an operator deleted', async () => {
      const t = await firstVersion()
      const deleted = DEFAULT_NOTICES[0].key
      for (const [id, row] of t.rows) if (row.key === deleted) t.rows.delete(id)

      await t.service.insertDefaultNotices()

      expect(keys(t)).toContain(ADDED)
      expect(keys(t)).not.toContain(deleted)
    })

    it('does not reach an install whose notices an operator manages', async () => {
      const t = withCollection()
      t.rows.set('own', { key: 'own' })
      await t.service.insertDefaultNotices()
      delete t.settings.defaultNoticesVersion

      await t.service.insertDefaultNotices()

      expect(keys(t)).toEqual(['own'])
      expect(t.settings.defaultNoticesVersion).toBe(DEFAULT_NOTICES_VERSION)
    })
  })

  it('never stops the start of the API', async () => {
    const t = withCollection()
    t.notificationModel.exists.mockRejectedValue(new Error('db down'))

    await expect(t.service.insertDefaultNotices()).resolves.toBeUndefined()
    expect(() => t.service.onModuleInit()).not.toThrow()
    expect(t.error).toHaveBeenCalled()
  })
})

describe('NotificationsService views', () => {
  const view = {
    notificationId: String(NOTIFICATION_ID),
    type: 'impression' as const,
    variantId: 'v1',
  }
  const totals = (t: any) =>
    t.notificationModel.bulkWrite.mock.calls.flatMap(([ops]: any[]) =>
      ops.map((op: any) => op.updateOne.update.$inc),
    )

  it('counts 20 equal views at the same time once', async () => {
    const t = withStates({})

    await Promise.all(
      Array.from({ length: 20 }, () => t.service.recordEvents(user(), [view])),
    )
    await t.service.recordEvents(user(), [view, view])

    expect(t.row().impressions).toBe(1)
    expect(totals(t)).toEqual([
      { 'stats.impressions': 1, 'stats.byVariant.v1.impressions': 1 },
    ])
    expect(t.metrics.recordEvent).toHaveBeenCalledTimes(1)
  })

  it('counts again on the next UTC day, and always stores the last view', async () => {
    jest.useFakeTimers({
      now: new Date('2030-04-10T23:59:00.000Z'),
      doNotFake: ['nextTick', 'setImmediate'],
    })
    try {
      const t = withStates({})
      await t.service.recordEvents(user(), [view])
      jest.setSystemTime(new Date('2030-04-10T23:59:30.000Z'))
      await t.service.recordEvents(user(), [view])
      expect(t.row()).toMatchObject({
        impressions: 1,
        lastSeenAt: new Date('2030-04-10T23:59:30.000Z'),
      })

      jest.setSystemTime(new Date('2030-04-11T00:00:00.000Z'))
      await t.service.recordEvents(user(), [view])
      expect(t.row()).toMatchObject({ impressions: 2, countedDay: '2030-04-11' })
    } finally {
      jest.useRealTimers()
    }
  })

  it('loses no view when two tabs open with several new notices', async () => {
    const ids = ['a1', 'a2', 'a3', 'a4'].map(
      (end) => new Types.ObjectId(`507f1f77bcf86cd7994390${end}`),
    )
    const t = withStates({})
    t.notificationModel.find.mockImplementation(() =>
      chain(ids.map((_id) => activeRecord({ _id }))),
    )
    // As the database does: an insert fails when the row came after the start
    // of the request, and an ordered request stops there.
    t.stateModel.bulkWrite.mockImplementation(
      async (ops: any[], { ordered = true } = {}) => {
        const before = new Set(t.rows.keys())
        let collided = false
        for (const { updateOne: op } of ops) {
          await new Promise((resolve) => setImmediate(resolve))
          const key = `${op.filter.user}:${op.filter.notification}`
          if (t.rows.has(key) && !before.has(key)) {
            collided = true
            if (ordered) break
            continue
          }
          t.rows.set(key, { ...op.update.$setOnInsert, ...op.update.$set })
        }
        if (collided) throw { code: 11000 }
      },
    )
    const views = ids.map((id) => ({
      notificationId: String(id),
      type: 'impression' as const,
    }))

    await Promise.all([
      t.service.recordEvents(user(), views),
      t.service.recordEvents(user(), views),
    ])

    expect([...t.rows.values()].map((row) => row.impressions)).toEqual([
      1, 1, 1, 1,
    ])
  })

  it('runs the first write again after a duplicate key', async () => {
    const t = withStates({})
    t.stateModel.bulkWrite.mockRejectedValueOnce({ code: 11000 })

    await t.service.recordEvents(user(), [view])

    expect(t.row().impressions).toBe(1)
  })
})

describe('NotificationsService actions that close', () => {
  const survey = {
    key: 'survey-invite',
    dismiss: { enabled: true, mode: 'snooze', snoozeHours: 1 },
    variants: [
      {
        id: 'v1',
        title: 'Survey',
        actions: [
          { label: 'Open', href: '/x' },
          { label: 'Remind Me Later', type: 'snooze', hours: 1 },
          { label: 'Already Submitted', type: 'done' },
          { label: 'Broken', type: 'snooze' },
        ],
      },
    ],
  }
  const press = (t: ReturnType<typeof withStates>, actionIndex: number) =>
    t.service.dismiss(user(), String(NOTIFICATION_ID), {
      actionIndex,
      variantId: 'v1',
    })

  afterEach(() => jest.useRealTimers())
  const clock = () =>
    jest.useFakeTimers({
      now: new Date('2030-04-10T12:00:00.000Z'),
      doNotFake: ['nextTick', 'setImmediate'],
    })

  it('brings back "Remind Me Later" and never "Already Submitted"', async () => {
    clock()
    const t = withStates(survey)

    await press(t, 1)
    expect(await t.shown()).toEqual([])
    expect(t.row()).not.toHaveProperty('dismissedAt')
    expect(t.row()).not.toHaveProperty('clickedAt')

    jest.setSystemTime(new Date('2030-04-10T13:00:01.000Z'))
    expect(await t.shown()).toEqual(['survey-invite'])

    await press(t, 2)
    jest.setSystemTime(new Date('2035-04-10T13:00:01.000Z'))
    expect(await t.shown()).toEqual([])
    expect(t.row().doneAt).toEqual(new Date('2030-04-10T13:00:01.000Z'))
    expect(t.row()).not.toHaveProperty('clickedAt')
  })

  it('stores the click of a link that closes, and follows the close mode', async () => {
    clock()
    const t = withStates(survey)

    await press(t, 0)

    expect(t.row()).toMatchObject({
      clickedAt: new Date(),
      dismissedAt: new Date(),
      snoozedUntil: new Date('2030-04-10T13:00:00.000Z'),
    })
    expect(t.notificationModel.updateOne).toHaveBeenCalledWith(
      { _id: String(NOTIFICATION_ID) },
      {
        $inc: {
          'stats.dismisses': 1,
          'stats.byVariant.v1.dismisses': 1,
          'stats.clicks': 1,
          'stats.byVariant.v1.clicks': 1,
        },
      },
    )
  })

  it.each([
    ['closes the notice', (t: ReturnType<typeof withStates>) => press(t, 0), 1],
    [
      'leaves it open',
      (t: ReturnType<typeof withStates>) =>
        t.service.recordEvents(user(), [
          {
            notificationId: String(NOTIFICATION_ID),
            type: 'click',
            variantId: 'v1',
          },
        ]),
      0,
    ],
  ])('counts one click of a link that %s', async (_name, click, closes) => {
    const t = withStates(survey)

    await click(t)

    const totals: Record<string, number> = {}
    const updates = [
      ...t.notificationModel.updateOne.mock.calls.map(([, update]) => update),
      ...t.notificationModel.bulkWrite.mock.calls.flatMap(([ops]) =>
        ops.map((op: any) => op.updateOne.update),
      ),
    ]
    for (const { $inc } of updates) {
      for (const [path, by] of Object.entries<number>($inc)) {
        totals[path] = (totals[path] ?? 0) + by
      }
    }
    expect(totals['stats.clicks']).toBe(1)
    expect(totals['stats.byVariant.v1.clicks']).toBe(1)
    expect(totals['stats.dismisses'] ?? 0).toBe(closes)

    const daily = t.metrics.recordEvent.mock.calls.map(([event]) => event)
    expect(daily.filter((event) => event.type === 'click')).toEqual([
      expect.objectContaining({ notificationId: String(NOTIFICATION_ID) }),
    ])
  })

  it.each([
    ['an action that is not there', { actionIndex: 9, variantId: 'v1' }],
    ['an unknown variant', { actionIndex: 1, variantId: 'nope' }],
    ['no variant', { actionIndex: 1 }],
    ['a snooze without hours', { actionIndex: 3, variantId: 'v1' }],
  ])('refuses %s', async (_name, input) => {
    const t = withStates(survey)
    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID), input),
    ).rejects.toThrow(BadRequestException)
    expect(t.rows.size).toBe(0)
  })

  it.each([undefined, null, 0, -1, NaN])(
    'shows no close button for a snooze of %p hours',
    async (snoozeHours) => {
      const t = withStates({
        ...survey,
        dismiss: { enabled: true, mode: 'snooze', snoozeHours },
      })
      const feed = await t.service.getFeed(user(), V2)

      expect(feed.notifications[0].dismissible).toBe(false)
      await expect(
        t.service.dismiss(user(), String(NOTIFICATION_ID)),
      ).rejects.toThrow('no time to come back')
    },
  )

  it('shows the close button for a snooze with hours', async () => {
    const feed = await withStates(survey).service.getFeed(user(), V2)
    expect(feed.notifications[0].dismissible).toBe(true)
  })

  it('closes nothing that cannot be closed, on any path', async () => {
    const t = withStates({ ...survey, dismiss: { enabled: false } })
    for (const input of [
      {},
      { actionIndex: 0, variantId: 'v1' },
      { actionIndex: 1, variantId: 'v1' },
      { actionIndex: 2, variantId: 'v1' },
    ]) {
      await expect(
        t.service.dismiss(user(), String(NOTIFICATION_ID), input),
      ).rejects.toThrow('cannot be dismissed')
    }
    await t.service.recordEvents(user(), [
      { notificationId: String(NOTIFICATION_ID), type: 'dismiss' },
    ])
    expect(t.rows.size).toBe(0)
  })

  it('keeps a notice on screen inside its time between views', async () => {
    clock()
    const t = withStates({ frequency: { minHoursBetweenImpressions: 24 } })
    const id = String(NOTIFICATION_ID)
    await t.service.recordEvents(user(), [
      { notificationId: id, type: 'impression' },
    ])

    expect(await t.shown({ showing: [id] })).toEqual(['upgrade-to-pro'])
    expect(await t.shown()).toEqual([])
    jest.setSystemTime(new Date('2030-04-11T12:00:01.000Z'))
    expect(await t.shown()).toEqual(['upgrade-to-pro'])
  })
})

describe('NotificationsService with a failing metrics writer', () => {
  const withBrokenMetrics = (records: any[]) => {
    const t = build({ engineEnabled: true }, records)
    const statsModel: any = { updateOne: jest.fn() }
    const metrics = new NotificationMetricsService(statsModel)
    jest.spyOn(metrics as any, 'bucket').mockImplementation(() => {
      throw new Error('broken counter')
    })
    const warn = jest
      .spyOn((metrics as any).logger, 'warn')
      .mockImplementation(() => undefined)
    const service = new NotificationsService(
      t.notificationModel,
      t.stateModel,
      t.settingsModel,
      t.contextLoader,
      metrics,
    )
    return { ...t, service, warn }
  }

  it('still serves the feed', async () => {
    const t = withBrokenMetrics([activeRecord()])

    const feed = await t.service.getFeed(user(), V2)

    expect(feed.notifications.map((n) => n.key)).toEqual(['upgrade-to-pro'])
    expect(t.warn).toHaveBeenCalled()
  })

  it('still records a dismissal', async () => {
    const t = withBrokenMetrics([activeRecord()])

    await expect(
      t.service.dismiss(user(), String(NOTIFICATION_ID)),
    ).resolves.toEqual({ success: true })
    expect(t.stateModel.updateOne).toHaveBeenCalledTimes(1)
  })
})
