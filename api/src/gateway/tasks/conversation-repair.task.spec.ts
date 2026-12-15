import {
  ConversationRepairTask,
  REPAIR_STALL_MS,
} from './conversation-repair.task'

describe('ConversationRepairTask', () => {
  let conversations: { resumeStalledRepairs: jest.Mock }
  let task: ConversationRepairTask
  let redis: { set: jest.Mock; eval: jest.Mock }

  beforeEach(() => {
    conversations = { resumeStalledRepairs: jest.fn().mockResolvedValue(0) }
    task = new ConversationRepairTask(conversations as any)
    redis = {
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn().mockResolvedValue(1),
    }
    jest.spyOn(task as any, 'redisClient').mockReturnValue(redis)
  })

  it('takes the lock, queues stalled repairs again, and releases the lock', async () => {
    const now = Date.now()
    await task.run()
    expect(redis.set).toHaveBeenCalledWith(
      'lock:conversation-repair',
      expect.any(String),
      'PX',
      9 * 60 * 1000,
      'NX',
    )
    const before: Date = conversations.resumeStalledRepairs.mock.calls[0][0]
    expect(Math.abs(before.getTime() - (now - REPAIR_STALL_MS))).toBeLessThan(
      1000,
    )
    expect(redis.eval.mock.calls[0][3]).toBe(redis.set.mock.calls[0][1])
  })

  it('skips the run when another process holds the lock', async () => {
    redis.set.mockResolvedValue(null)
    await task.run()
    expect(conversations.resumeStalledRepairs).not.toHaveBeenCalled()
  })

  it('skips the run when Redis is unreachable', async () => {
    redis.set.mockRejectedValue(new Error('down'))
    jest
      .spyOn((task as any).logger, 'error')
      .mockImplementation(() => undefined)
    await task.run()
    expect(conversations.resumeStalledRepairs).not.toHaveBeenCalled()
  })

  it('releases the lock when the run fails', async () => {
    conversations.resumeStalledRepairs.mockRejectedValue(new Error('db down'))
    jest
      .spyOn((task as any).logger, 'error')
      .mockImplementation(() => undefined)
    await task.run()
    expect(redis.eval).toHaveBeenCalled()
  })
})
