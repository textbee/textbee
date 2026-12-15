import * as mongoose from 'mongoose'
import {
  DEVICE_ALERT_LOG_TTL_SECONDS,
  DeviceAlertLogSchema,
} from './device-alert-log.schema'

describe('DeviceAlertLogSchema', () => {
  it('deletes an entry 90 days after it was written', () => {
    expect(DEVICE_ALERT_LOG_TTL_SECONDS).toBe(90 * 24 * 60 * 60)
    expect(DeviceAlertLogSchema.indexes()).toContainEqual([
      { at: -1 },
      expect.objectContaining({
        expireAfterSeconds: DEVICE_ALERT_LOG_TTL_SECONDS,
      }),
    ])
  })

  it('lists the entries of one event, of a device and of an account, newest first', () => {
    const keys = DeviceAlertLogSchema.indexes().map(([key]) => key)
    expect(keys).toContainEqual({ event: 1, at: -1, _id: -1 })
    expect(keys).toContainEqual({ device: 1, at: -1 })
    expect(keys).toContainEqual({ user: 1, at: -1 })
  })

  it('stores channel results without ids of their own', () => {
    const Model = mongoose.model(
      'DeviceAlertLogSchemaSpec',
      DeviceAlertLogSchema,
    )
    const entry = new Model({
      user: new mongoose.Types.ObjectId(),
      device: new mongoose.Types.ObjectId(),
      event: 'offline',
      at: new Date(),
      channels: [{ channel: 'email', result: 'sent' }],
    })

    expect(entry.toObject().channels).toEqual([
      { channel: 'email', result: 'sent' },
    ])
    expect(entry.validateSync()).toBeUndefined()
  })
})
