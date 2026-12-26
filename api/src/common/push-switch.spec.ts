import { pushIsOff, turnPushOff } from './push-switch'

describe('push switch', () => {
  it('is on until the start of the API turns it off', () => {
    expect(pushIsOff()).toBe(false)
    turnPushOff()
    expect(pushIsOff()).toBe(true)
  })
})
