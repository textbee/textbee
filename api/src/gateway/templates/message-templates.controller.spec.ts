import { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Test } from '@nestjs/testing'
import { Types } from 'mongoose'
import request from 'supertest'
import { InMemoryModel } from '../../../test/in-memory-model'
import { AuthGuard } from '../../auth/guards/auth.guard'
import { MessageTemplate } from './message-template.schema'
import { MessageTemplatesController } from './message-templates.controller'
import { MessageTemplatesService } from './message-templates.service'

// The template routes through the real Nest pipeline, so the status codes
// and bodies a client sees are the ones checked.
jest.setTimeout(20_000)

describe('message template routes', () => {
  const user = { _id: new Types.ObjectId() }
  const other = new Types.ObjectId()
  let app: INestApplication
  let model: InMemoryModel

  beforeEach(async () => {
    model = new InMemoryModel()
    const signedIn = {
      canActivate: (context: any) => {
        context.switchToHttp().getRequest().user = user
        return true
      },
    }
    const moduleRef = await Test.createTestingModule({
      controllers: [MessageTemplatesController],
      providers: [
        MessageTemplatesService,
        { provide: getModelToken(MessageTemplate.name), useValue: model },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue(signedIn)
      .compile()
    app = moduleRef.createNestApplication()
    app.setGlobalPrefix('api/v1')
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  const api = () => request(app.getHttpServer())
  const base = '/api/v1/gateway/templates'

  it('creates, lists, updates and deletes a template', async () => {
    const created = await api()
      .post(base)
      .send({ name: 'Ready', body: 'Hi {{ name }}' })
      .expect(201)
    expect(created.body.data).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        name: 'Ready',
        variables: ['name'],
        useCount: 0,
        lastUsedAt: null,
      }),
    )
    const id = created.body.data.id

    const listed = await api().get(base).expect(200)
    expect(listed.body.data.map((t) => t.id)).toEqual([id])

    const updated = await api()
      .patch(`${base}/${id}`)
      .send({ name: 'Ready now' })
      .expect(200)
    expect(updated.body.data).toEqual(
      expect.objectContaining({ name: 'Ready now', body: 'Hi {{ name }}' }),
    )

    await api().delete(`${base}/${id}`).expect(204, '')
    expect(model.rows).toHaveLength(0)
  })

  it('answers 409 for a name the account already has', async () => {
    model.seed({ user: user._id, name: 'Ready', body: 'Hi' })
    await api()
      .post(base)
      .send({ name: 'Ready', body: 'Hi' })
      .expect(409, { message: 'A template with this name already exists' })
  })

  it('answers 400 at the limit', async () => {
    for (let i = 0; i < 100; i++) {
      model.seed({ user: user._id, name: `T${i}`, body: 'Hi' })
    }
    await api()
      .post(base)
      .send({ name: 'More', body: 'Hi' })
      .expect(400, { message: 'Template limit reached (100)' })
  })

  it('never shows, changes or deletes a template of another account', async () => {
    const theirs = model.seed({ user: other, name: 'Theirs', body: 'Hi' })
    const listed = await api().get(base).expect(200)
    expect(listed.body.data).toEqual([])
    await api()
      .patch(`${base}/${theirs._id}`)
      .send({ name: 'Mine' })
      .expect(404, { message: 'Template not found' })
    await api()
      .delete(`${base}/${theirs._id}`)
      .expect(404, { message: 'Template not found' })
    expect(model.rows).toEqual([expect.objectContaining({ name: 'Theirs' })])
  })
})
