import { Types } from 'mongoose'
import { UserRollupService } from './user-rollup.service'

const USER_ID = new Types.ObjectId('507f1f77bcf86cd799439011')

const chain = (result: any) => {
  const node: any = {}
  node.select = jest.fn().mockReturnValue(node)
  node.sort = jest.fn().mockReturnValue(node)
  node.limit = jest.fn().mockReturnValue(node)
  node.lean = jest.fn().mockResolvedValue(result)
  return node
}

const build = (devices: any[] = [], apiKeyCount = 0) => {
  const userModel: any = {
    updateOne: jest.fn().mockResolvedValue(undefined),
    bulkWrite: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
    countDocuments: jest.fn().mockResolvedValue(0),
    find: jest.fn().mockImplementation(() => chain([])),
  }
  const deviceModel: any = {
    find: jest.fn().mockImplementation(() => chain(devices)),
    findOne: jest.fn().mockImplementation(() => chain(null)),
    aggregate: jest.fn().mockResolvedValue([]),
  }
  const apiKeyModel: any = {
    countDocuments: jest.fn().mockResolvedValue(apiKeyCount),
    findOne: jest.fn().mockImplementation(() => chain(null)),
    aggregate: jest.fn().mockResolvedValue([]),
  }
  const smsModel: any = {
    findOne: jest.fn().mockImplementation(() => chain(null)),
    aggregate: jest.fn().mockResolvedValue([]),
  }
  const subscriptionModel: any = {
    find: jest.fn().mockImplementation(() => chain([])),
    aggregate: jest.fn().mockResolvedValue([]),
  }

  const service = new UserRollupService(
    userModel,
    deviceModel,
    apiKeyModel,
    smsModel,
    subscriptionModel,
  )
  return {
    service,
    userModel,
    deviceModel,
    apiKeyModel,
    smsModel,
    subscriptionModel,
  }
}

const setOf = (t: ReturnType<typeof build>) =>
  t.userModel.updateOne.mock.calls[0][1].$set

describe('UserRollupService.recomputeForUser', () => {
  it('sums the device counters and counts live API keys', async () => {
    const t = build(
      [
        { sentSMSCount: 40, appVersionCode: 19 },
        { sentSMSCount: 2, appVersionCode: 20 },
      ],
      3,
    )

    await t.service.recomputeForUser(USER_ID)

    expect(setOf(t)).toMatchObject({
      'rollup.deviceCount': 2,
      'rollup.apiKeyCount': 3,
      'rollup.totalSentSms': 42,
    })
    // A derived write must not masquerade as a change to the account.
    expect(t.userModel.updateOne.mock.calls[0][2]).toEqual({ timestamps: false })
    // Only keys for the user's own code count, never a phone's sign-in key or an app's key
    expect(t.apiKeyModel.countDocuments).toHaveBeenCalledWith({
      user: USER_ID,
      revokedAt: null,
      source: { $nin: ['device-link', 'app-connection'] },
    })
  })

  it('keeps the oldest app build across the account', async () => {
    const t = build([
      { sentSMSCount: 0, appVersionCode: 20 },
      { sentSMSCount: 0, appVersionCode: 17 },
      { sentSMSCount: 0, appVersionCode: 19 },
    ])

    await t.service.recomputeForUser(USER_ID)

    expect(setOf(t)['rollup.minAppVersionCode']).toBe(17)
  })

  it('prefers the heartbeat version over the registration one', async () => {
    const t = build([
      { sentSMSCount: 0, appVersionCode: 14, appVersionInfo: { versionCode: 20 } },
    ])

    await t.service.recomputeForUser(USER_ID)

    // The dashboard resolves the effective version the same way round.
    expect(setOf(t)['rollup.minAppVersionCode']).toBe(20)
  })

  it('records no version at all rather than zero when none was reported', async () => {
    const t = build([{ sentSMSCount: 5 }])

    await t.service.recomputeForUser(USER_ID)

    // Zero would read as an ancient build and wrongly demand an update.
    expect(setOf(t)['rollup.minAppVersionCode']).toBeNull()
  })

  it('handles an account with nothing on it', async () => {
    const t = build([], 0)

    await t.service.recomputeForUser(USER_ID)

    expect(setOf(t)).toMatchObject({
      'rollup.deviceCount': 0,
      'rollup.apiKeyCount': 0,
      'rollup.totalSentSms': 0,
    })
    expect(setOf(t)['rollup.computedAt']).toBeInstanceOf(Date)
  })

  it('projects the device read, since device documents are large now', async () => {
    const t = build([])
    await t.service.recomputeForUser(USER_ID)
    const node = t.deviceModel.find.mock.results[0].value
    expect(node.select).toHaveBeenCalledWith(
      'sentSMSCount appVersionCode appVersionInfo.versionCode',
    )
  })
})

describe('UserRollupService.recomputeAll', () => {
  const twoAccounts = () => [
    { _id: new Types.ObjectId() },
    { _id: new Types.ObjectId() },
  ]

  it('walks every account in id order and stops at the end', async () => {
    const t = build()
    const first = twoAccounts()
    t.userModel.find
      .mockImplementationOnce(() => chain(first))
      .mockImplementationOnce(() => chain([]))

    const processed = await t.service.recomputeAll({ batchSize: 2 })

    expect(processed).toBe(2)
    expect(t.userModel.bulkWrite).toHaveBeenCalledTimes(1)
    expect(t.userModel.bulkWrite.mock.calls[0][0]).toHaveLength(2)
  })

  it('reads each collection once per batch, not once per account', async () => {
    const t = build()
    t.userModel.find
      .mockImplementationOnce(() => chain(twoAccounts()))
      .mockImplementationOnce(() => chain([]))

    await t.service.recomputeAll({ batchSize: 2 })

    // The application and the database are in different regions, so a round trip
    // per account is the difference between minutes and hours over the base.
    expect(t.deviceModel.aggregate).toHaveBeenCalledTimes(1)
    expect(t.apiKeyModel.aggregate).toHaveBeenCalledTimes(1)
    expect(t.apiKeyModel.aggregate.mock.calls[0][0][0].$match.source).toEqual({
      $nin: ['device-link', 'app-connection'],
    })
    expect(t.deviceModel.find).not.toHaveBeenCalled()
    expect(t.apiKeyModel.countDocuments).not.toHaveBeenCalled()
  })

  it('applies the grouped counts to the right account', async () => {
    const t = build()
    const [a, b] = twoAccounts()
    t.userModel.find
      .mockImplementationOnce(() => chain([a, b]))
      .mockImplementationOnce(() => chain([]))
    t.deviceModel.aggregate.mockResolvedValue([
      { _id: a._id, deviceCount: 2, totalSentSms: 42, minAppVersionCode: 17 },
    ])
    t.apiKeyModel.aggregate.mockResolvedValue([
      { _id: b._id, apiKeyCount: 3 },
    ])

    await t.service.recomputeAll({ batchSize: 2 })

    const ops = t.userModel.bulkWrite.mock.calls[0][0]
    const forA = ops.find((o: any) => String(o.updateOne.filter._id) === String(a._id))
    const forB = ops.find((o: any) => String(o.updateOne.filter._id) === String(b._id))
    expect(forA.updateOne.update.$set).toMatchObject({
      'rollup.deviceCount': 2,
      'rollup.totalSentSms': 42,
      'rollup.minAppVersionCode': 17,
      'rollup.apiKeyCount': 0,
    })
    // An account absent from a group has none of that thing, not unknown.
    expect(forB.updateOne.update.$set).toMatchObject({
      'rollup.deviceCount': 0,
      'rollup.apiKeyCount': 3,
      'rollup.minAppVersionCode': null,
    })
  })

  it('can be narrowed to accounts never computed', async () => {
    const t = build()
    t.userModel.find.mockImplementation(() => chain([]))

    await t.service.recomputeAll({ onlyMissing: true })

    expect(t.userModel.find).toHaveBeenCalledWith({
      'rollup.computedAt': { $exists: false },
    })
  })

  it('repairs the never-measured and the stale together', async () => {
    const t = build()
    t.userModel.find.mockImplementation(() => chain([]))

    await t.service.recomputeAll({ staleAfterDays: 30 })

    const filter = t.userModel.find.mock.calls[0][0]
    expect(filter.$or[0]).toEqual({ 'rollup.computedAt': { $exists: false } })
    expect(filter.$or[1]['rollup.computedAt'].$lt).toBeInstanceOf(Date)
  })

  it('stops at maxAccounts so a nightly repair stays bounded', async () => {
    const t = build()
    t.userModel.find.mockImplementation(() => chain(twoAccounts()))

    const processed = await t.service.recomputeAll({
      batchSize: 2,
      maxAccounts: 2,
    })

    expect(processed).toBe(2)
    // Would otherwise loop forever on a mock that always returns a page.
    expect(t.userModel.find).toHaveBeenCalledTimes(1)
  })
})
