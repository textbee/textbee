import { Types } from 'mongoose'
import { ConversationRepairProcessor } from './conversation-repair.processor'

describe('ConversationRepairProcessor', () => {
  const userId = String(new Types.ObjectId())
  const deviceId = String(new Types.ObjectId())
  let conversations: {
    repairDeviceBatch: jest.Mock
    enqueueDeviceRepair: jest.Mock
    recordRepairStep: jest.Mock
  }
  let processor: ConversationRepairProcessor
  const job = (step: number) => ({ data: { userId, deviceId, step } }) as any

  beforeEach(() => {
    conversations = {
      repairDeviceBatch: jest.fn(),
      enqueueDeviceRepair: jest.fn().mockResolvedValue(undefined),
      recordRepairStep: jest.fn().mockResolvedValue(undefined),
    }
    processor = new ConversationRepairProcessor(conversations as any)
  })

  it('queues the next batch while rows are left', async () => {
    conversations.repairDeviceBatch.mockResolvedValue({
      more: true,
      kept: ['row-2'],
    })
    await processor.removeDevice({
      data: { userId, deviceId, step: 2, kept: ['row-1'] },
    } as any)
    const [user, device, kept] = conversations.repairDeviceBatch.mock.calls[0]
    expect(String(user)).toBe(userId)
    expect(String(device)).toBe(deviceId)
    expect(kept).toEqual(['row-1'])
    // Rows kept once travel to the next batch
    expect(conversations.enqueueDeviceRepair).toHaveBeenCalledWith(
      { userId, deviceId, kept: ['row-2'] },
      3,
    )
    expect(String(conversations.recordRepairStep.mock.calls[0][0])).toBe(
      deviceId,
    )
    expect(conversations.recordRepairStep.mock.calls[0][1]).toBe(3)
  })

  it('stops when no row lists the device', async () => {
    conversations.repairDeviceBatch.mockResolvedValue({ more: false, kept: [] })
    await processor.removeDevice(job(0))
    expect(conversations.enqueueDeviceRepair).not.toHaveBeenCalled()
    // The stored repair is done
    expect(conversations.recordRepairStep.mock.calls[0][1]).toBeNull()
  })

  it('fails the job so the queue tries it again', async () => {
    conversations.repairDeviceBatch.mockRejectedValue(new Error('timeout'))
    jest
      .spyOn((processor as any).logger, 'error')
      .mockImplementation(() => undefined)
    await expect(processor.removeDevice(job(1))).rejects.toThrow('timeout')
    expect(conversations.enqueueDeviceRepair).not.toHaveBeenCalled()
    expect(conversations.recordRepairStep).not.toHaveBeenCalled()
  })
})
