import {
  NotificationMetricsService,
  utcDay,
} from './notification-metrics.service'

const AT = new Date('2026-10-26T10:00:00.000Z')
const DAY = '2026-10-26'

const build = () => {
  const statsModel: any = {
    updateOne: jest.fn().mockResolvedValue(undefined),
  }
  const metrics = new NotificationMetricsService(statsModel)
  return { metrics, statsModel }
}

describe('NotificationMetricsService', () => {
  it('writes nothing until flushed, then one upsert per day', async () => {
    const t = build()

    t.metrics.recordFeed({ outcome: 'engine_off', latencyMs: 12, at: AT })
    t.metrics.recordFeed({ outcome: 'engine_off', latencyMs: 40, at: AT })
    expect(t.statsModel.updateOne).not.toHaveBeenCalled()

    await t.metrics.flush()

    expect(t.statsModel.updateOne).toHaveBeenCalledTimes(1)
    const [filter, update, options] = t.statsModel.updateOne.mock.calls[0]
    expect(filter).toEqual({ day: DAY })
    expect(options).toEqual({ upsert: true })
    expect(update.$setOnInsert).toEqual({ day: DAY })
    // No latency for feeds where the engine did not evaluate candidates.
    expect(update.$inc).toEqual({
      feeds: 2,
      feedsEngineOff: 2,
    })
  })

  it('records latency only for feeds where the engine evaluated candidates', async () => {
    const t = build()

    t.metrics.recordFeed({ outcome: 'global_off', latencyMs: 5, at: AT })
    t.metrics.recordFeed({ outcome: 'no_candidates', latencyMs: 7, at: AT })
    t.metrics.recordFeed({ outcome: 'served', latencyMs: 40, at: AT })
    t.metrics.recordFeed({ outcome: 'zero_served', latencyMs: 600, at: AT })
    await t.metrics.flush()

    expect(t.statsModel.updateOne.mock.calls[0][1].$inc).toEqual({
      feeds: 4,
      feedsGlobalOff: 1,
      feedsNoCandidates: 1,
      feedsZeroServed: 1,
      latencyMsTotal: 640,
      'latencyBuckets.lt50': 1,
      'latencyBuckets.lt1500': 1,
    })
  })

  it('counts served and filtered records by id, reason and unknown attribute', async () => {
    const t = build()

    t.metrics.recordFeed({
      outcome: 'served',
      latencyMs: 200,
      userId: 'u1',
      served: [{ id: 'a1', kind: 'campaign', dismissible: true } as any],
      filtered: [
        {
          id: 'b2',
          key: 'b',
          reason: 'audience_failed',
          trace: {
            kind: 'all',
            result: 'unknown',
            children: [
              {
                kind: 'leaf',
                result: 'unknown',
                attr: 'usage.monthlyPercent',
                op: 'gte',
              },
              {
                kind: 'leaf',
                result: 'unknown',
                attr: 'usage.monthlyPercent',
                op: 'lt',
              },
            ],
          },
        } as any,
      ],
      at: AT,
    })
    await t.metrics.flush()

    const inc = t.statsModel.updateOne.mock.calls[0][1].$inc
    expect(inc).toMatchObject({
      feeds: 1,
      'latencyBuckets.lt500': 1,
      'servedById.a1': 1,
      'filteredByIdReason.b2:audience_failed': 1,
      'filteredByReason.audience_failed': 1,
      'unknownAttrs.usage_monthlyPercent': 1,
    })
    expect(inc.capBlockedBySystem).toBeUndefined()
  })

  it('flags a feed of only undismissable system tiles while something was capped', async () => {
    const t = build()

    t.metrics.recordFeed({
      outcome: 'served',
      latencyMs: 10,
      userId: 'u1',
      served: [{ id: 'a1', kind: 'system', dismissible: false } as any],
      filtered: [{ id: 'b2', key: 'b', reason: 'capped' } as any],
      at: AT,
    })
    await t.metrics.flush()

    const update = t.statsModel.updateOne.mock.calls[0][1]
    expect(update.$inc.capBlockedBySystem).toBe(1)
    expect(update.$addToSet).toEqual({ capBlockedSample: { $each: ['u1'] } })
  })

  it('keeps errors, cache use and events apart', async () => {
    const t = build()

    t.metrics.recordFeedError(AT)
    t.metrics.recordCandidateCache(true, AT)
    t.metrics.recordCandidateCache(false, AT)
    t.metrics.recordEvent({ notificationId: 'a1', type: 'impression', at: AT })
    t.metrics.recordEvent({ notificationId: 'a1', type: 'click', at: AT })
    t.metrics.recordEvent({ notificationId: 'a1', type: 'dismiss', at: AT })
    t.metrics.recordEvent({
      notificationId: 'a1',
      type: 'dismiss',
      migrated: true,
      at: AT,
    })
    await t.metrics.flush()

    expect(t.statsModel.updateOne.mock.calls[0][1].$inc).toEqual({
      feeds: 1,
      feedsErrored: 1,
      candidateCacheHits: 1,
      candidateCacheMisses: 1,
      'impressionsById.a1': 1,
      'clicksById.a1': 1,
      'dismissesById.a1': 1,
      'migratedDismissesById.a1': 1,
    })
  })

  it('does not resend counters that were already flushed', async () => {
    const t = build()

    t.metrics.recordFeedError(AT)
    await t.metrics.flush()
    await t.metrics.flush()

    expect(t.statsModel.updateOne).toHaveBeenCalledTimes(1)
  })

  it('survives a failed write', async () => {
    const t = build()
    t.statsModel.updateOne.mockRejectedValueOnce(new Error('connection lost'))

    t.metrics.recordFeedError(AT)
    await expect(t.metrics.flush()).resolves.toBeUndefined()
  })

  it('flushes on module destroy', async () => {
    const t = build()

    t.metrics.recordFeedError(new Date())
    await t.metrics.onModuleDestroy()

    expect(t.statsModel.updateOne).toHaveBeenCalledWith(
      { day: utcDay(new Date()) },
      expect.objectContaining({ $inc: { feeds: 1, feedsErrored: 1 } }),
      { upsert: true },
    )
  })

  it('never throws from a public method, and warns at most once a minute', async () => {
    const t = build()
    jest.spyOn(t.metrics as any, 'bucket').mockImplementation(() => {
      throw new Error('broken counter')
    })
    const warn = jest
      .spyOn((t.metrics as any).logger, 'warn')
      .mockImplementation(() => undefined)

    expect(() =>
      t.metrics.recordFeed({ outcome: 'served', latencyMs: 1, at: AT }),
    ).not.toThrow()
    expect(() =>
      t.metrics.recordFeed({ outcome: 'served', latencyMs: 1, at: AT }),
    ).not.toThrow()
    expect(() => t.metrics.recordFeedError(AT)).not.toThrow()
    expect(() => t.metrics.recordCandidateCache(true, AT)).not.toThrow()
    expect(() =>
      t.metrics.recordEvent({ notificationId: 'a1', type: 'click', at: AT }),
    ).not.toThrow()

    // One warning per method within the minute.
    expect(warn).toHaveBeenCalledTimes(4)
  })

  it('does not throw when the coverage write fails', async () => {
    const t = build()
    t.statsModel.updateOne.mockRejectedValueOnce(new Error('connection lost'))
    jest
      .spyOn((t.metrics as any).logger, 'warn')
      .mockImplementation(() => undefined)

    await expect(
      t.metrics.recordCoverage({
        accounts: 1,
        rollupComputed: 1,
        milestoneFirstSms: 1,
        stateRows: 1,
      }),
    ).resolves.toBeUndefined()
  })
})
