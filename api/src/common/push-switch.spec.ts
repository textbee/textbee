describe('push switch', () => {
  it('is on until the start of the API turns it off, whatever the environment says', async () => {
    delete process.env.FIREBASE_PROJECT_ID
    const { pushIsOff, turnPushOff } = await import('./push-switch')
    expect(pushIsOff()).toBe(false)
    turnPushOff()
    expect(pushIsOff()).toBe(true)
  })
})
