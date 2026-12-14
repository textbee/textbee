import { Types } from 'mongoose'
import { ConversationRepairProcessor } from './conversation-repair.processor'

describe('ConversationRepairProcessor', () => {
  const userId = String(new Types.ObjectId())
  const deviceId = String(new Types.ObjectId())
  let conversations: {
    repairDeviceBatch: jest.Mock
    enqueueDeviceRepair: jest.Mock
  }
  let processor: ConversationRepairProcessor
  const job = (step: number) => ({ data: { userId, deviceId, step } }) as any

  beforeEach(() => {
    conversations = {
      repairDeviceBatch: jest.fn(),
      enqueueDeviceRepair: jest.fn().mockResolvedValue(undefined),
    }
    processor = new ConversationRepairProcessor(conversations as any)
  })

  it('queues the next batch while rows are left', async () => {
    conversations.repairDeviceBatch.mockResolvedValue(true)
    await processor.removeDevice(job(2))
    const [user, device] = conversations.repairDeviceBatch.mock.calls[0]
    expect(String(user)).toBe(userId)
    expect(String(device)).toBe(deviceId)
    expect(conversations.enqueueDeviceRepair).toHaveBeenCalledWith(
      { userId, deviceId },
      3,
    )
  })

  it('stops when no row lists the device', async () => {
    conversations.repairDeviceBatch.mockResolvedValue(false)
    await processor.removeDevice(job(0))
    expect(conversations.enqueueDeviceRepair).not.toHaveBeenCalled()
  })

  it('fails the job so the queue tries it again', async () => {
    conversations.repairDeviceBatch.mockRejectedValue(new Error('timeout'))
    jest
      .spyOn((processor as any).logger, 'error')
      .mockImplementation(() => undefined)
    await expect(processor.removeDevice(job(1))).rejects.toThrow('timeout')
    expect(conversations.enqueueDeviceRepair).not.toHaveBeenCalled()
  })
})
