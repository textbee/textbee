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
      expect.objectContaining({ source: undefined, snoozeHours: 4 }),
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
      expect.objectContaining({ source: 'migration', snoozeHours: 8760 }),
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

  it('passes the pressed action through', async () => {
    const t = build()

    await t.controller.dismiss(t.req, 'n1', { actionIndex: 0, variantId: 'v1' })

    expect(t.service.dismiss).toHaveBeenCalledWith(
      t.req.user,
      'n1',
      expect.objectContaining({ actionIndex: 0, variantId: 'v1' }),
    )
  })

  it('still accepts a call without a body', async () => {
    const t = build()
    await expect(t.controller.dismiss(t.req, 'n1', undefined)).resolves.toEqual(
      { success: true },
    )
  })

  it.each([
    [{ actionIndex: -1 }],
    [{ actionIndex: 1.5 }],
    [{ actionIndex: '0' }],
    [{ variantId: 1 }],
    [{ snoozeHours: '4' }],
  ])('rejects %p', async (body) => {
    const t = build()
    await expect(
      t.controller.dismiss(t.req, 'n1', body as any),
    ).rejects.toThrow(BadRequestException)
    expect(t.service.dismiss).not.toHaveBeenCalled()
  })
})

describe('NotificationsController.getFeed', () => {
  const request = async (query: Record<string, unknown>) => {
    const service: any = { getFeed: jest.fn().mockResolvedValue({}) }
    const user = { _id: 'u1' }
    await new NotificationsController(service).getFeed({ user } as any, query)
    expect(service.getFeed.mock.calls[0][0]).toBe(user)
    return service.getFeed.mock.calls[0][1]
  }
  const id = (n: number) => n.toString(16).padStart(24, '0')

  it('reads the version, the page load and the ids on screen', async () => {
    expect(
      await request({ v: '2', load: 'k3v9', showing: `${id(1)}, ${id(2)}` }),
    ).toEqual({ version: 2, load: 'k3v9', showing: [id(1), id(2)] })
  })

  it('has no version for a dashboard that sends nothing', async () => {
    expect(await request({})).toEqual({
      version: undefined,
      load: undefined,
      showing: [],
    })
  })

  it('leaves wrong values out instead of failing', async () => {
    expect(
      await request({
        v: ['2'],
        load: { $ne: null },
        showing: `nope,${id(1)},{"$ne":1}`,
      }),
    ).toEqual({ version: undefined, load: undefined, showing: [id(1)] })
  })

  it('limits the number of ids and the length of the load text', async () => {
    const many = Array.from({ length: 30 }, (_, i) => id(i + 1)).join(',')
    const result = await request({ load: 'x'.repeat(500), showing: many })
    expect(result.showing).toHaveLength(20)
    expect(result.load).toHaveLength(64)
  })
})
