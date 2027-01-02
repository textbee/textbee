import axios from 'axios'
import { Types } from 'mongoose'
import { InMemoryModel, matches, Row } from '../../test/in-memory-model'
import { WebhookService } from './webhook.service'

// The retry sweep, the delivery and the auto-disable job together, on
// in-memory collections and a clock that the tests move.

jest.mock('axios')
const mockedAxios = axios as jest.Mocked<typeof axios>

const MINUTE = 60 * 1000
const DAY = 24 * 60 * MINUTE
const STEP = 30 * MINUTE
const START = Date.parse('2026-12-01T00:00:00Z')

class Notifications extends InMemoryModel {
  // Mongoose documents can save themselves; the delivery relies on it
  findOneAndUpdate(filter: Row, update: Row, options: Row = {}): any {
    return super.findOneAndUpdate(filter, update, options).then((copy: any) => {
      if (!copy) return null
      const row = this.rows.find((entry) => entry._id === copy._id)
      copy.save = async () => {
        const { save: _save, ...fields } = copy
        Object.assign(row, fields)
      }
      return copy
    })
  }

  find(filter: Row): any {
    const found = this.rows.filter((row) => matches(row, filter))
    return { sort: () => ({ limit: async () => found }) }
  }

  // Runs the $match stages of the auto-disable job and counts per webhook
  async aggregate(stages: Row[]) {
    const [first, ...others] = stages
      .filter((stage) => stage.$match)
      .map((stage) => stage.$match)
    const counts = new Map<string, Row>()
    for (const row of this.rows) {
      const _finalizedAt = row.lastDeliveryAttemptAt ?? row.createdAt
      if (!matches({ ...row, _finalizedAt }, first)) continue
      const key = String(row.webhookSubscription)
      const group = counts.get(key) ?? {
        _id: row.webhookSubscription,
        count: 0,
      }
      counts.set(key, { ...group, count: group.count + 1 })
    }
    return [...counts.values()].filter((group) =>
      others.every((match) => matches(group, match)),
    )
  }
}

describe('a webhook that always fails', () => {
  beforeEach(() => {
    jest.useFakeTimers({
      now: START,
      doNotFake: [
        'nextTick',
        'queueMicrotask',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    })
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
    delete process.env.ADMIN_EMAIL
  })

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  // 50 messages at the start, then the sweep every 30 minutes and the
  // auto-disable job every day
  const run = async (failure: unknown, days: number) => {
    mockedAxios.post.mockReset().mockRejectedValue(failure)
    const webhooks = new InMemoryModel()
    const notifications = new Notifications()
    const webhook = webhooks.seed({
      user: new Types.ObjectId(),
      isActive: true,
      deletedAt: null,
      deliveryUrl: 'https://example.com/hook',
      signingSecret: 'a-signing-secret-of-enough-length',
    })
    for (let i = 0; i < 50; i++) {
      notifications.seed({
        webhookSubscription: webhook._id,
        payload: {},
        deliveryAttemptCount: 0,
        deliveredAt: null,
        deliveryAttemptAbortedAt: null,
        nextDeliveryAttemptAt: null,
      })
    }
    const queued: string[] = []
    const service = new WebhookService(
      webhooks as any,
      notifications as any,
      {
        addWebhookDeliveryJob: async (id: string) => {
          queued.push(id)
        },
      } as any,
      {} as any, // mailService
      { findOne: async () => null } as any,
      {} as any, // billingService
      {} as any, // deviceModel
    )

    let pausedOnDay: number | undefined
    for (let at = STEP; at <= days * DAY; at += STEP) {
      jest.setSystemTime(START + at)
      await service.checkForNotificationsToDeliver()
      for (const id of queued.splice(0))
        await service.attemptWebhookDelivery(id)
      if (at % DAY === 0) {
        await service.autoDisableSubscriptionsWithHighFailureRate()
        if (!webhook.isActive) pausedOnDay ??= at / DAY
      }
    }
    return { rows: notifications.rows, pausedOnDay }
  }

  it('gives up on a 429 at the 7th attempt, so the webhook is paused', async () => {
    const { rows, pausedOnDay } = await run(
      { response: { status: 429, data: '' } },
      3,
    )
    for (const row of rows) {
      expect(row.deliveryAttemptCount).toBe(7)
      expect(row.deliveryAttemptAbortedAt).toBeInstanceOf(Date)
      expect(row.errorType).toBe('retryable')
    }
    expect(pausedOnDay).toBe(2)
  })

  it('gives up on a 404 at the 3rd attempt, so the webhook is paused', async () => {
    const { rows, pausedOnDay } = await run(
      { response: { status: 404, data: '' } },
      2,
    )
    expect(rows.every((row) => row.deliveryAttemptCount === 3)).toBe(true)
    expect(pausedOnDay).toBe(1)
  })

  // The 10th attempt would come after the 30 days that the sweep looks back
  it.each([
    ['a 503', { response: { status: 503, data: '' } }],
    ['a network error', new Error('connect ECONNREFUSED')],
  ])('makes 9 attempts in about 11 days after %s', async (_name, failure) => {
    const { rows } = await run(failure, 45)
    for (const row of rows) {
      expect(row.deliveryAttemptCount).toBe(9)
      const lastDay = (row.lastDeliveryAttemptAt.getTime() - START) / DAY
      expect(Math.floor(lastDay)).toBe(11)
    }
  })
})
