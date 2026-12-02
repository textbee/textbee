import { BadRequestException } from '@nestjs/common'
import { NotificationsController } from './notifications.controller'

describe('NotificationsController.dismiss', () => {
  const build = () => {
    const service: any = {
      dismiss: jest.fn().mockResolvedValue({ success: true }),
    }
    const controller = new NotificationsController(service)
    const req: any = { user: { _id: 'u1' } }
    return { controller, service, req }
  }

  it('passes no source for a normal dismissal', async () => {
    const t = build()

    await t.controller.dismiss(t.req, 'n1', { snoozeHours: 4 })

    expect(t.service.dismiss).toHaveBeenCalledWith(
      t.req.user,
      'n1',
      4,
      undefined,
    )
  })

  it('passes a migration source through', async () => {
    const t = build()

    await t.controller.dismiss(t.req, 'n1', {
      snoozeHours: 8760,
      source: 'migration',
    })

    expect(t.service.dismiss).toHaveBeenCalledWith(
      t.req.user,
      'n1',
      8760,
      'migration',
    )
  })

  it.each([['other'], [''], [1], [null]])(
    'rejects source %p',
    async (source) => {
      const t = build()

      await expect(
        t.controller.dismiss(t.req, 'n1', { source } as any),
      ).rejects.toThrow(BadRequestException)
      expect(t.service.dismiss).not.toHaveBeenCalled()
    },
  )
})
