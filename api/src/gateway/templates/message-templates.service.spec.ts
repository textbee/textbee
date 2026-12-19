import { HttpException } from '@nestjs/common'
import { Types } from 'mongoose'
import { InMemoryModel } from '../../../test/in-memory-model'
import {
  MAX_TEMPLATES,
  MessageTemplatesService,
  missingVariablesMessage,
  presentTemplate,
  TEMPLATE_ERRORS,
  templateListQuery,
} from './message-templates.service'

async function failure(work: Promise<unknown>) {
  try {
    await work
  } catch (e) {
    expect(e).toBeInstanceOf(HttpException)
    return { status: e.getStatus(), body: e.getResponse() }
  }
  throw new Error('expected a failure')
}

describe('MessageTemplatesService', () => {
  const user = { _id: new Types.ObjectId() }
  const other = { _id: new Types.ObjectId() }
  let model: InMemoryModel
  let service: MessageTemplatesService
  let billing: { getUserLimits: jest.Mock; templateUpgradeAvailable: jest.Mock }

  const planLimit = (templateLimit: number | undefined) =>
    billing.getUserLimits.mockResolvedValue({ templateLimit })

  beforeEach(() => {
    model = new InMemoryModel()
    billing = {
      getUserLimits: jest.fn().mockResolvedValue({ templateLimit: -1 }),
      templateUpgradeAvailable: jest.fn().mockResolvedValue(true),
    }
    service = new MessageTemplatesService(model as any, billing as any)
  })

  describe('create', () => {
    it('saves a template with a trimmed name and no uses', async () => {
      const { data } = await service.create(user, {
        name: '  Order ready ',
        body: 'Hi {{ name }}, order {{ id }} is ready',
      })
      expect(data).toEqual(
        expect.objectContaining({
          name: 'Order ready',
          body: 'Hi {{ name }}, order {{ id }} is ready',
          variables: ['name', 'id'],
          lastUsedAt: null,
          useCount: 0,
        }),
      )
      expect(model.rows[0].user).toBe(user._id)
    })

    it.each([
      ['an empty name', { name: '   ', body: 'Hi' }, TEMPLATE_ERRORS.name],
      [
        'a long name',
        { name: 'n'.repeat(61), body: 'Hi' },
        TEMPLATE_ERRORS.name,
      ],
      [
        'a name that is not text',
        { name: 5, body: 'Hi' },
        TEMPLATE_ERRORS.name,
      ],
      ['an empty body', { name: 'A', body: ' \n ' }, TEMPLATE_ERRORS.body],
      [
        'a long body',
        { name: 'A', body: 'b'.repeat(1601) },
        TEMPLATE_ERRORS.body,
      ],
    ])('refuses %s', async (_case, input, message) => {
      expect(await failure(service.create(user, input))).toEqual({
        status: 400,
        body: { message },
      })
    })

    it('takes the longest name and body', async () => {
      const { data } = await service.create(user, {
        name: 'n'.repeat(60),
        body: 'b'.repeat(1600),
      })
      expect(data.name).toHaveLength(60)
      expect(data.body).toHaveLength(1600)
    })

    it('refuses a name the account already has', async () => {
      model.seed({ user: user._id, name: 'Promo', body: 'Hi' })
      expect(
        await failure(service.create(user, { name: 'Promo', body: 'Yo' })),
      ).toEqual({ status: 409, body: { message: TEMPLATE_ERRORS.nameTaken } })
    })

    it('lets two accounts use the same name', async () => {
      model.seed({ user: other._id, name: 'Promo', body: 'Hi' })
      await expect(
        service.create(user, { name: 'Promo', body: 'Yo' }),
      ).resolves.toBeDefined()
    })

    it('answers 409 when the unique index catches a parallel save', async () => {
      model.create = jest.fn().mockRejectedValue({ code: 11000 })
      expect(
        await failure(service.create(user, { name: 'Promo', body: 'Yo' })),
      ).toEqual({ status: 409, body: { message: TEMPLATE_ERRORS.nameTaken } })
    })

    it(`stops at ${MAX_TEMPLATES} templates when the plan sets no limit`, async () => {
      for (let i = 0; i < MAX_TEMPLATES; i++) {
        model.seed({ user: user._id, name: `T${i}`, body: 'Hi' })
      }
      expect(
        await failure(service.create(user, { name: 'One more', body: 'Hi' })),
      ).toEqual({
        status: 400,
        body: {
          message:
            'You have reached the maximum of 1,000 templates. Delete a template or contact support@textbee.dev.',
          hasReachedLimit: true,
          templateLimit: 1000,
          templateCount: 1000,
        },
      })
      expect(billing.getUserLimits).toHaveBeenCalledWith(String(user._id))
    })

    it('treats a missing limit as no limit', async () => {
      planLimit(undefined)
      for (let i = 0; i < 5; i++) {
        model.seed({ user: user._id, name: `T${i}`, body: 'Hi' })
      }
      await expect(
        service.create(user, { name: 'More', body: 'Hi' }),
      ).resolves.toBeDefined()
    })

    it('stops at the plan limit', async () => {
      planLimit(1)
      model.seed({ user: user._id, name: 'First', body: 'Hi' })
      expect(
        await failure(service.create(user, { name: 'Second', body: 'Hi' })),
      ).toEqual({
        status: 400,
        body: {
          message:
            'Your plan allows up to 1 template and you have 1. Delete one, upgrade your plan, or contact support@textbee.dev for a higher limit.',
          hasReachedLimit: true,
          templateLimit: 1,
          templateCount: 1,
        },
      })
      expect(model.rows).toHaveLength(1)
      expect(billing.templateUpgradeAvailable).toHaveBeenCalledWith(
        String(user._id),
        1,
      )
    })

    it.each([
      [
        'no bigger plan exists',
        () => billing.templateUpgradeAvailable.mockResolvedValue(false),
      ],
      [
        'the plan lookup fails',
        () =>
          billing.templateUpgradeAvailable.mockRejectedValue(new Error('down')),
      ],
    ])('points to support, not an upgrade, when %s', async (_case, setUp) => {
      setUp()
      planLimit(1)
      model.seed({ user: user._id, name: 'First', body: 'Hi' })
      const { body } = await failure(
        service.create(user, { name: 'Second', body: 'Hi' }),
      )
      expect((body as any).message).toBe(
        'Your plan allows up to 1 template and you have 1. Delete one or contact support@textbee.dev for a higher limit.',
      )
    })

    it.each([
      [
        'with an upgrade',
        true,
        'To add a new one, delete 3, upgrade your plan, or contact support@textbee.dev for a higher limit.',
      ],
      [
        'with no bigger plan',
        false,
        'To add a new one, delete 3 or contact support@textbee.dev for a higher limit.',
      ],
    ])(
      'over the limit after a plan change, %s, says the templates still work and how many to delete',
      async (_case, canUpgrade, next) => {
        billing.templateUpgradeAvailable.mockResolvedValue(canUpgrade)
        planLimit(3)
        for (let i = 0; i < 5; i++) {
          model.seed({ user: user._id, name: `T${i}`, body: 'Hi' })
        }
        expect(
          await failure(service.create(user, { name: 'New', body: 'Hi' })),
        ).toEqual({
          status: 400,
          body: {
            message: `Your plan allows up to 3 templates and you have 5. They all still work. ${next}`,
            hasReachedLimit: true,
            templateLimit: 3,
            templateCount: 5,
          },
        })

        // Deleting that many is enough for a new one
        model.rows.splice(0, 3)
        await expect(
          service.create(user, { name: 'New', body: 'Hi' }),
        ).resolves.toBeDefined()
      },
    )

    it.each([
      [2, 'you have 2. They all still work. To add one,'],
      [0, 'you have 0. To add one,'],
    ])(
      'with a limit of 0 and %i templates does not suggest deleting',
      async (count, text) => {
        planLimit(0)
        for (let i = 0; i < count; i++) {
          model.seed({ user: user._id, name: `T${i}`, body: 'Hi' })
        }
        const { body } = await failure(
          service.create(user, { name: 'New', body: 'Hi' }),
        )
        expect((body as any).message).toBe(
          `Your plan allows up to 0 templates and ${text} upgrade your plan or contact support@textbee.dev for a higher limit.`,
        )
      },
    )

    it('uses an explicit plan limit above the cap exactly as set', async () => {
      planLimit(MAX_TEMPLATES + 500)
      for (let i = 0; i < MAX_TEMPLATES; i++) {
        model.seed({ user: user._id, name: `T${i}`, body: 'Hi' })
      }
      await expect(
        service.create(user, { name: 'More', body: 'Hi' }),
      ).resolves.toBeDefined()
    })

    it('keeps templates over the limit usable, editable and deletable', async () => {
      planLimit(1)
      const a = model.seed({ user: user._id, name: 'A', body: 'Hi {{ n }}' })
      model.seed({ user: user._id, name: 'B', body: 'Yo' })
      expect(
        (await service.list(user, templateListQuery({}))).data,
      ).toHaveLength(2)
      await expect(
        service.update(user, String(a._id), { body: 'Hello {{ n }}' }),
      ).resolves.toBeDefined()
      const sent = await service.resolveSend(user, {
        templateId: String(a._id),
        variables: { n: 'Sam' },
      } as any)
      expect(sent.body.message).toBe('Hello Sam')
      await service.remove(user, String(a._id))
      expect(model.rows).toHaveLength(1)
      expect(
        (await failure(service.create(user, { name: 'C', body: 'Hi' }))).status,
      ).toBe(400)
    })

    it('answers 503 and saves nothing when the limit cannot be read', async () => {
      billing.getUserLimits.mockRejectedValue(new Error('down'))
      const log = jest
        .spyOn(console, 'error')
        .mockImplementation(() => undefined)
      expect(
        (await failure(service.create(user, { name: 'A', body: 'Hi' }))).status,
      ).toBe(503)
      expect(model.rows).toHaveLength(0)
      log.mockRestore()
    })

    it('takes back a create that a parallel one pushed past the limit', async () => {
      for (let i = 0; i < MAX_TEMPLATES - 1; i++) {
        model.seed({ user: user._id, name: `T${i}`, body: 'Hi' })
      }
      // This create saw 99 before a parallel one stored the 100th
      const count = model.countDocuments.bind(model)
      model.countDocuments = jest
        .fn()
        .mockResolvedValueOnce(MAX_TEMPLATES - 1)
        .mockImplementation(count)
      model.seed({ user: user._id, name: 'Parallel', body: 'Hi' })
      expect(
        await failure(service.create(user, { name: 'Late', body: 'Hi' })),
      ).toEqual({
        status: 400,
        body: {
          message:
            'You have reached the maximum of 1,000 templates. Delete a template or contact support@textbee.dev.',
          hasReachedLimit: true,
          templateLimit: 1000,
          templateCount: 1000,
        },
      })
      expect(model.rows).toHaveLength(MAX_TEMPLATES)
      expect(model.rows.some((r) => r.name === 'Late')).toBe(false)
    })

    it('counts only the account own templates toward the limit', async () => {
      for (let i = 0; i < MAX_TEMPLATES; i++) {
        model.seed({ user: other._id, name: `T${i}`, body: 'Hi' })
      }
      await expect(
        service.create(user, { name: 'Mine', body: 'Hi' }),
      ).resolves.toBeDefined()
    })
  })

  describe('list', () => {
    it('shows the last used first, then never used by name, and only own', async () => {
      model.seed({ user: user._id, name: 'b never', body: 'x' })
      model.seed({
        user: user._id,
        name: 'old',
        body: 'x',
        lastUsedAt: new Date('2026-01-01'),
      })
      model.seed({ user: user._id, name: 'a never', body: 'x' })
      model.seed({
        user: user._id,
        name: 'new',
        body: 'x',
        lastUsedAt: new Date('2026-06-01'),
      })
      model.seed({ user: other._id, name: 'theirs', body: 'x' })
      const { data, meta } = await service.list(user, templateListQuery({}))
      expect(data.map((t) => t.name)).toEqual([
        'new',
        'old',
        'a never',
        'b never',
      ])
      expect(meta).toEqual({ page: 1, limit: 100, total: 4, totalPages: 1 })
    })

    it('sorts names without regard to case', async () => {
      model.seed({ user: user._id, name: 'banana', body: 'x' })
      model.seed({ user: user._id, name: 'Cherry', body: 'x' })
      model.seed({ user: user._id, name: 'apple', body: 'x' })
      const { data } = await service.list(user, templateListQuery({}))
      expect(data.map((t) => t.name)).toEqual(['apple', 'banana', 'Cherry'])
    })

    it('returns 100 by default, so a client that ignores paging gets them all', async () => {
      for (let i = 0; i < 100; i++) {
        model.seed({
          user: user._id,
          name: `T${String(i).padStart(3, '0')}`,
          body: 'x',
        })
      }
      const { data, meta } = await service.list(user, templateListQuery({}))
      expect(data).toHaveLength(100)
      expect(meta).toEqual({ page: 1, limit: 100, total: 100, totalPages: 1 })
    })

    it('pages names equal without case in a fixed order', async () => {
      model.seed({ user: user._id, name: 'abc', body: 'x' })
      model.seed({ user: user._id, name: 'Abc', body: 'x' })
      const names: string[] = []
      for (const page of ['1', '2']) {
        const { data } = await service.list(
          user,
          templateListQuery({ page, limit: '1' }),
        )
        names.push(...data.map((t) => t.name))
      }
      expect(names.sort()).toEqual(['Abc', 'abc'])
    })

    it('pages with page and limit', async () => {
      for (let i = 0; i < 5; i++) {
        model.seed({ user: user._id, name: `T${i}`, body: 'x' })
      }
      const second = await service.list(
        user,
        templateListQuery({ page: '2', limit: '2' }),
      )
      expect(second.data.map((t) => t.name)).toEqual(['T2', 'T3'])
      expect(second.meta).toEqual({
        page: 2,
        limit: 2,
        total: 5,
        totalPages: 3,
      })
      const past = await service.list(
        user,
        templateListQuery({ page: '4', limit: '2' }),
      )
      expect(past.data).toEqual([])
    })

    it('finds names by text, case ignored, with regex characters taken literally', async () => {
      model.seed({ user: user._id, name: 'Order ready', body: 'x' })
      model.seed({ user: user._id, name: 'Reorder (Pro)', body: 'x' })
      model.seed({ user: user._id, name: 'Promo', body: 'x' })
      model.seed({ user: other._id, name: 'Order theirs', body: 'x' })
      const found = await service.list(
        user,
        templateListQuery({ search: ' ORDER ' }),
      )
      expect(found.data.map((t) => t.name)).toEqual([
        'Order ready',
        'Reorder (Pro)',
      ])
      expect(found.meta.total).toBe(2)
      const literal = await service.list(
        user,
        templateListQuery({ search: '(pro)' }),
      )
      expect(literal.data.map((t) => t.name)).toEqual(['Reorder (Pro)'])
      const none = await service.list(user, templateListQuery({ search: '.*' }))
      expect(none.data).toEqual([])
    })
  })

  describe('templateListQuery', () => {
    it.each([
      [{}, { page: 1, limit: 100, search: '' }],
      [
        { page: '3', limit: '20' },
        { page: 3, limit: 20, search: '' },
      ],
      [
        { page: '0', limit: '-5' },
        { page: 1, limit: 100, search: '' },
      ],
      [
        { page: 'x', limit: 'y' },
        { page: 1, limit: 100, search: '' },
      ],
      [{ limit: '500' }, { page: 1, limit: 100, search: '' }],
      [{ search: ['a'] }, { page: 1, limit: 100, search: '' }],
    ])('reads %j', (input, expected) => {
      expect(templateListQuery(input as any)).toEqual(expected)
    })

    it('refuses a search longer than a name can be', () => {
      expect(() => templateListQuery({ search: 'n'.repeat(61) })).toThrow(
        TEMPLATE_ERRORS.search,
      )
    })
  })

  describe('update', () => {
    it('changes only the fields sent', async () => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      const { data } = await service.update(user, String(row._id), {
        body: 'Hello {{ x }}',
      })
      expect(data).toEqual(
        expect.objectContaining({ name: 'A', body: 'Hello {{ x }}' }),
      )
    })

    it('keeps its own name without a conflict', async () => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      await expect(
        service.update(user, String(row._id), { name: 'A' }),
      ).resolves.toBeDefined()
    })

    it('refuses the name of another template', async () => {
      model.seed({ user: user._id, name: 'Taken', body: 'Hi' })
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      expect(
        await failure(service.update(user, String(row._id), { name: 'Taken' })),
      ).toEqual({ status: 409, body: { message: TEMPLATE_ERRORS.nameTaken } })
    })

    it('refuses an empty change and bad lengths', async () => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      expect(
        (await failure(service.update(user, String(row._id), {}))).status,
      ).toBe(400)
      expect(
        await failure(service.update(user, String(row._id), { name: '' })),
      ).toEqual({ status: 400, body: { message: TEMPLATE_ERRORS.name } })
      expect(
        await failure(
          service.update(user, String(row._id), { body: 'b'.repeat(1601) }),
        ),
      ).toEqual({ status: 400, body: { message: TEMPLATE_ERRORS.body } })
    })
  })

  describe('ownership', () => {
    it.each(['update', 'remove'] as const)(
      '%s answers 404 for a template of another account',
      async (method) => {
        const theirs = model.seed({ user: other._id, name: 'A', body: 'Hi' })
        const call =
          method === 'update'
            ? service.update(user, String(theirs._id), { name: 'Mine' })
            : service.remove(user, String(theirs._id))
        expect(await failure(call)).toEqual({
          status: 404,
          body: { message: 'Template not found' },
        })
        expect(model.rows).toEqual([expect.objectContaining({ name: 'A' })])
      },
    )

    it('answers 404 for an id that is not an ObjectId', async () => {
      expect((await failure(service.remove(user, 'nope'))).status).toBe(404)
    })

    it('removes an own template', async () => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      await service.remove(user, String(row._id))
      expect(model.rows).toHaveLength(0)
    })
  })

  describe('resolveSend', () => {
    it('leaves a body without templateId as it is', async () => {
      const body = { message: 'Hi', recipients: ['+15550100123'] }
      expect(await service.resolveSend(user, body)).toEqual({ body })
    })

    it('fills the template with the variables', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ name }}, {{ count }} items{{ missing }}{{ empty }}',
      })
      const result = await service.resolveSend(user, {
        templateId: String(row._id),
        variables: { name: 'Ada', count: 3, empty: null, extra: 'x' },
        recipients: ['+15550100123'],
      })
      expect(result.body).toEqual(
        expect.objectContaining({
          message: 'Hi Ada, 3 items',
          recipients: ['+15550100123'],
        }),
      )
      expect(result.templateId).toEqual(row._id)
    })

    it('keeps a value for a variable named __proto__', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ __proto__ }}',
      })
      const { body } = await service.resolveSend<Record<string, any>>(user, {
        templateId: String(row._id),
        variables: JSON.parse('{"__proto__":"Ada"}'),
      })
      expect(body.message).toBe('Hi Ada')
    })

    it('never reads a variable from the object prototype', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'x{{ constructor }}',
      })
      const { body } = await service.resolveSend<Record<string, any>>(user, {
        templateId: String(row._id),
        variables: {},
      })
      expect(body.message).toBe('x')
    })

    it.each([
      ['message', { message: 'Hi' }],
      ['smsBody', { smsBody: 'Hi' }],
    ])('refuses templateId with %s', async (_field, extra) => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      expect(
        await failure(
          service.resolveSend(user, { templateId: String(row._id), ...extra }),
        ),
      ).toEqual({
        status: 400,
        body: { message: 'Send either message or templateId, not both' },
      })
    })

    it('refuses variables that are not an object', async () => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      expect(
        await failure(
          service.resolveSend(user, {
            templateId: String(row._id),
            variables: ['a'],
          }),
        ),
      ).toEqual({ status: 400, body: { message: TEMPLATE_ERRORS.variables } })
    })

    it('answers 404 for a template of another account', async () => {
      const theirs = model.seed({ user: other._id, name: 'A', body: 'Hi' })
      expect(
        await failure(
          service.resolveSend(user, { templateId: String(theirs._id) }),
        ),
      ).toEqual({ status: 404, body: { message: 'Template not found' } })
    })

    it.each([
      ['a nested object', { name: { x: 1 } }, TEMPLATE_ERRORS.variables],
      ['a list value', { name: ['a'] }, TEMPLATE_ERRORS.variables],
      [
        'a value over the message limit',
        { name: 'x'.repeat(9001) },
        TEMPLATE_ERRORS.variableLength,
      ],
      [
        'too many values',
        Object.fromEntries(
          Array.from({ length: 101 }, (_, i) => [`v${i}`, 'x']),
        ),
        TEMPLATE_ERRORS.variableCount,
      ],
    ])('refuses %s', async (_case, variables, message) => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ name }}',
      })
      expect(
        await failure(
          service.resolveSend(user, { templateId: String(row._id), variables }),
        ),
      ).toEqual({ status: 400, body: { message } })
    })

    it('refuses a fill that passes the limit before building it', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: '{{a}}'.repeat(320),
      })
      expect(
        await failure(
          service.resolveSend(user, {
            templateId: String(row._id),
            variables: { a: 'x'.repeat(9000) },
          }),
        ),
      ).toEqual({ status: 400, body: { message: TEMPLATE_ERRORS.tooLong } })
    })

    it('uses defaults for missing, empty and blank values', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ name | there }}, {{ a | x }}{{ b | y }}{{ c | z }}',
      })
      const { body } = await service.resolveSend<Record<string, any>>(user, {
        templateId: String(row._id),
        variables: { a: '', b: '  ', c: null },
      })
      expect(body.message).toBe('Hi there, xyz')
    })

    it('sends empty values as before without strictVariables', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ name }}',
      })
      for (const strictVariables of [undefined, false]) {
        const { body } = await service.resolveSend<Record<string, any>>(user, {
          templateId: String(row._id),
          strictVariables,
        })
        expect(body.message).toBe('Hi ')
      }
    })

    it('refuses a strict send that misses values without a default', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ name }}, {{ order }} {{ city | here }} {{ note }}',
      })
      expect(
        await failure(
          service.resolveSend(user, {
            templateId: String(row._id),
            variables: { order: ' ', note: 'ok' },
            strictVariables: true,
          }),
        ),
      ).toEqual({
        status: 400,
        body: { message: missingVariablesMessage(['name', 'order']) },
      })
      expect(missingVariablesMessage(['name', 'order'])).toBe(
        'strictVariables is on and these template variables have no value: name, order',
      )
    })

    it('takes a strict send with every value or default', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ name }}, {{ city | here }}',
      })
      const { body } = await service.resolveSend<Record<string, any>>(user, {
        templateId: String(row._id),
        variables: { name: 'Ada' },
        strictVariables: true,
      })
      expect(body.message).toBe('Hi Ada, here')
    })

    it('refuses strictVariables that is not true or false', async () => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      expect(
        await failure(
          service.resolveSend(user, {
            templateId: String(row._id),
            strictVariables: 'yes',
          }),
        ),
      ).toEqual({
        status: 400,
        body: { message: TEMPLATE_ERRORS.strictVariables },
      })
    })

    it('lists variable names without defaults', () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi {{ name | there }} {{ order }}',
      })
      expect(presentTemplate(row).variables).toEqual(['name', 'order'])
    })

    it('takes a fill that ends exactly at the limit', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'ab {{a}} {{ b }} {{a}}',
      })
      const { body } = await service.resolveSend<Record<string, any>>(user, {
        templateId: String(row._id),
        variables: { a: 'x'.repeat(4497), b: 'y' },
      })
      expect(body.message).toHaveLength(9000)
    })
  })

  describe('markUsed', () => {
    it('sets lastUsedAt and adds one use', async () => {
      const row = model.seed({
        user: user._id,
        name: 'A',
        body: 'Hi',
        useCount: 4,
      })
      await service.markUsed(user, row._id)
      expect(model.rows[0].useCount).toBe(5)
      expect(model.rows[0].lastUsedAt).toBeInstanceOf(Date)
    })

    it('does nothing without a template', async () => {
      const row = model.seed({ user: user._id, name: 'A', body: 'Hi' })
      await service.markUsed(user, undefined)
      expect(model.rows[0]).toEqual(row)
    })
  })
})
