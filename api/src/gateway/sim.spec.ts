import mongoose from 'mongoose'
import { Device, DeviceSchema } from './schemas/device.schema'
import { SMS, SMSSchema } from './schemas/sms.schema'
import { mergeSimNumbers } from './sim-numbers'
import { resolveSimUsedReport } from './sim-report'
import { resolveSimRequest, SIM_SLOT_MIN_APP_VERSION_CODE } from './sim-request'
import {
  parseSim,
  presentSimUsed,
  resolveRequestedSlot,
  simOfSlot,
} from './sim'
import { presentSms } from './sms-errors'

const SIM_ERROR = 'sim must be a whole number from 1 to 8. 1 is SIM 1, 2 is SIM 2.'
const dualSim = {
  sims: [
    { subscriptionId: 3, simSlotIndex: 0 },
    { subscriptionId: 7, simSlotIndex: 1 },
  ],
}
const newApp = { appVersionCode: SIM_SLOT_MIN_APP_VERSION_CODE, simInfo: dualSim }
const oldApp = { appVersionCode: 20, simInfo: dualSim }

describe('parseSim', () => {
  it.each([
    [1, 1],
    [8, 8],
    ['2', 2],
    [' 2 ', 2],
    ['02', 2],
  ])('reads %p as SIM %p', (value, sim) => expect(parseSim(value)).toBe(sim))

  it.each([[undefined], [null], [''], ['  ']])('reads %p as no SIM chosen', (value) =>
    expect(parseSim(value)).toBeUndefined(),
  )

  it.each([
    [0], ['0'], [9], ['9'], [-1], ['-1'], [1.5], ['1.5'], ['1e0'], ['SIM 1'],
    [true], [false], [NaN], [Infinity], [[1]], [{}],
  ])('refuses %p', (value) => expect(parseSim(value)).toBeNull())
})

describe('resolveRequestedSlot', () => {
  it('takes either field, or both when they agree', () => {
    expect(resolveRequestedSlot(1, undefined)).toEqual({ ok: true, slot: 0 })
    expect(resolveRequestedSlot(undefined, 0)).toEqual({ ok: true, slot: 0 })
    expect(resolveRequestedSlot(2, 1)).toEqual({ ok: true, slot: 1 })
    expect(resolveRequestedSlot('', 1)).toEqual({ ok: true, slot: 1 })
    expect(resolveRequestedSlot(2, null)).toEqual({ ok: true, slot: 1 })
    expect(resolveRequestedSlot(undefined, undefined)).toEqual({ ok: true, slot: undefined })
  })

  it('refuses two different SIMs, in words that show the two countings', () => {
    expect(resolveRequestedSlot(1, 1)).toEqual({
      ok: false,
      error:
        'sim and simSlotIndex name different SIMs: sim 1 is SIM 1, simSlotIndex 1 is SIM 2. Send only sim.',
    })
  })

  it('checks each field that is sent', () => {
    expect(resolveRequestedSlot(0, 0)).toEqual({ ok: false, error: SIM_ERROR })
    expect(resolveRequestedSlot(1, 9)).toMatchObject({
      ok: false,
      error: expect.stringContaining('simSlotIndex must be'),
    })
  })
})

describe('resolveSimRequest with sim', () => {
  it.each([
    ['an old app', oldApp],
    ['a new app', newApp],
    ['a new app with no SIM report', { appVersionCode: 22 }],
    ['an app that cannot choose a SIM', { appVersionCode: 10, simInfo: dualSim }],
    ['no device', null],
  ])('gives %s exactly what simSlotIndex gives', (_name, device) => {
    for (let sim = 1; sim <= 8; sim++) {
      expect(resolveSimRequest(device, { sim })).toEqual(
        resolveSimRequest(device, { simSlotIndex: sim - 1 }),
      )
    }
  })

  it('never stores or pushes sim itself', () => {
    expect(resolveSimRequest(newApp, { sim: 2 })).toEqual({
      ok: true,
      stored: { simSlotIndex: 1 },
      metadata: { simMappedSubscriptionId: 7 },
      payload: { simSlotIndex: 1, simSubscriptionId: 7 },
    })
  })

  it('ignores simSubscriptionId, also an invalid one', () => {
    expect(resolveSimRequest(newApp, { sim: 1, simSubscriptionId: 'x' })).toMatchObject({
      ok: true,
      stored: { simSlotIndex: 0 },
    })
  })

  it('falls back to simSubscriptionId when sim is empty', () => {
    expect(resolveSimRequest(newApp, { sim: '', simSubscriptionId: 7 })).toMatchObject({
      ok: true,
      stored: { simSubscriptionId: 7 },
    })
  })

  it('refuses sim 0 and does not send from the default SIM', () => {
    expect(resolveSimRequest(newApp, { sim: 0 })).toEqual({ ok: false, error: SIM_ERROR })
  })
})

describe('sim in replies', () => {
  it('leaves an unknown slot without sim', () => {
    for (const slot of [undefined, null, -1, 8, '0']) expect(simOfSlot(slot)).toBeUndefined()
    expect(presentSimUsed({ subscriptionId: 19 })).toEqual({ subscriptionId: 19 })
    expect(presentSimUsed(undefined)).toBeUndefined()
  })

  it('adds the requested and the used SIM to a message and keeps the older fields', () => {
    const stored = { _id: 'a', simSlotIndex: 0, simUsed: { subscriptionId: 7, slotIndex: 1 } }
    expect(presentSms(stored)).toMatchObject({
      sim: 1,
      simSlotIndex: 0,
      simUsed: { sim: 2, slotIndex: 1, subscriptionId: 7 },
    })
    // The stored object is not changed
    expect(stored).toEqual({ _id: 'a', simSlotIndex: 0, simUsed: { subscriptionId: 7, slotIndex: 1 } })
  })

  it('adds no sim for a subscription id request or a message without a SIM', () => {
    expect(presentSms({ _id: 'a', simSubscriptionId: 7 })).not.toHaveProperty('sim')
    const plain = presentSms({ _id: 'a' })
    expect(plain).not.toHaveProperty('sim')
    expect(plain).not.toHaveProperty('simUsed')
  })

  it('works on a message document', () => {
    const Message = mongoose.model('SimSpecSms', SMSSchema)
    const doc = new Message({ simSlotIndex: 1, simUsed: { slotIndex: 1 } } as Partial<SMS>)
    expect(JSON.parse(JSON.stringify(presentSms(doc)))).toMatchObject({
      sim: 2,
      simUsed: { sim: 2, slotIndex: 1 },
    })
  })

  it('adds sim to the SIM lists of a device and stores none of it', () => {
    const DeviceModel = mongoose.model('SimSpecDevice', DeviceSchema)
    const doc = new DeviceModel({
      simInfo: {
        sims: [{ sim: 5, subscriptionId: 3, simSlotIndex: 0 }, { subscriptionId: 9 }],
      },
      simNumbers: [{ slotIndex: 1, phoneNumber: '+15555550123' }],
    } as unknown as Partial<Device>)
    const reply = JSON.parse(JSON.stringify(doc))
    expect(reply.simInfo.sims[0]).toMatchObject({ sim: 1, simSlotIndex: 0, subscriptionId: 3 })
    expect(reply.simInfo.sims[1]).not.toHaveProperty('sim')
    expect(reply.simNumbers).toEqual([{ sim: 2, slotIndex: 1, phoneNumber: '+15555550123' }])
    expect(doc.toObject().simInfo.sims[0]).not.toHaveProperty('sim')
  })

  it('replies for a device with no SIM data', () => {
    const DeviceModel = mongoose.model('SimSpecDevice')
    expect(() => JSON.stringify(new DeviceModel({}))).not.toThrow()
  })

  it('reads the slot, not sim, from a phone report', () => {
    expect(resolveSimUsedReport({ simUsed: { sim: 2, slotIndex: 0 } })).toEqual({ slotIndex: 0 })
  })
})

describe('mergeSimNumbers with sim', () => {
  const phoneNumber = '+15555550123'
  it('stores the slot of sim', () => {
    expect(mergeSimNumbers([], [{ sim: 2, phoneNumber }])).toEqual({
      ok: true,
      simNumbers: [{ slotIndex: 1, phoneNumber }],
    })
  })

  it('takes an entry from a reply back as it is', () => {
    expect(mergeSimNumbers([], [{ sim: 1, slotIndex: 0, phoneNumber }])).toMatchObject({ ok: true })
  })

  it.each([
    ['no SIM', [{ phoneNumber }]],
    ['sim 0', [{ sim: 0, phoneNumber }]],
    ['two different SIMs', [{ sim: 1, slotIndex: 1, phoneNumber }]],
    ['one SIM named twice, once each way', [{ sim: 2, phoneNumber }, { slotIndex: 1, phoneNumber }]],
  ])('refuses %s', (_name, input) => {
    expect(mergeSimNumbers([], input).ok).toBe(false)
  })
})
