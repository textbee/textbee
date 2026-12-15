import { INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { getQueueToken } from '@nestjs/bull'
import { Test } from '@nestjs/testing'
import { Types } from 'mongoose'
import request from 'supertest'
import { bulkJobModels } from '../../../test/bulk-job-fakes'
import { AuthGuard } from '../../auth/guards/auth.guard'
import { BillingService } from '../../billing/billing.service'
import { GatewayService } from '../gateway.service'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { Device } from '../schemas/device.schema'
import { SMS } from '../schemas/sms.schema'
import { SMSBatch } from '../schemas/sms-batch.schema'
import { SmsQueueService } from '../queue/sms-queue.service'
import { BulkJobsController } from './bulk-jobs.controller'
import { BULK_JOBS_QUEUE, BulkJobsService } from './bulk-jobs.service'
import { BulkWaveControl } from './bulk-wave-control'
import { BulkJob } from './schemas/bulk-job.schema'
import { BulkJobRow } from './schemas/bulk-job-row.schema'

// The bulk job routes through the real Nest pipeline, so the status codes
// and bodies a client sees are the ones checked.
// Boots Nest and makes about 12 requests
jest.setTimeout(20_000)

describe('bulk job routes', () => {
  const user = { _id: new Types.ObjectId() }
  let app: INestApplication
  let models: ReturnType<typeof bulkJobModels>
  let device: Record<string, any>
  const queue = {
    add: jest.fn().mockResolvedValue({}),
    getJob: jest.fn().mockResolvedValue(null),
  }

  beforeEach(async () => {
    models = bulkJobModels()
    device = models.devices.seed({ user: user._id, enabled: true })
    const signedIn = {
      canActivate: (context: any) => {
        const req = context.switchToHttp().getRequest()
        req.user = user
        return true
      },
    }
    const moduleRef = await Test.createTestingModule({
      controllers: [BulkJobsController],
      providers: [
        BulkJobsService,
        BulkWaveControl,
        { provide: getModelToken(BulkJob.name), useValue: models.jobs },
        { provide: getModelToken(BulkJobRow.name), useValue: models.rows },
        { provide: getModelToken(Device.name), useValue: models.devices },
        { provide: getModelToken(SMSBatch.name), useValue: models.batches },
        { provide: getModelToken(SMS.name), useValue: models.sms },
        { provide: getQueueToken(BULK_JOBS_QUEUE), useValue: queue },
        { provide: getQueueToken('sms'), useValue: queue },
        { provide: SmsQueueService, useValue: {} },
        {
          provide: GatewayService,
          useValue: {
            resolveSenderDevice: jest.fn(async () => ({ ...device })),
            getRecipientsPreview: jest.fn(() => 'preview'),
          },
        },
        {
          provide: BillingService,
          useValue: {
            canPerformAction: jest.fn().mockResolvedValue({}),
            bulkSendLimitFor: jest.fn().mockResolvedValue(-1),
          },
        },
        {
          provide: SmsBatchStatusService,
          useValue: { refresh: jest.fn(), recompute: jest.fn() },
        },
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

  it('runs a job from draft to cancelled', async () => {
    const created = await api()
      .post('/api/v1/gateway/bulk-jobs')
      .send({ messageTemplate: 'Hi {{ name }}' })
      .expect(201)
    expect(created.body).toEqual({ id: expect.any(String), status: 'draft' })
    const id = created.body.id

    const rows = await api()
      .post(`/api/v1/gateway/bulk-jobs/${id}/rows`)
      .send({
        rows: [
          { phone: '+15550100123', vars: { name: 'Ada' } },
          { phone: 'x' },
        ],
      })
      .expect(200)
    expect(rows.body).toEqual({
      accepted: 1,
      duplicates: 0,
      invalid: [{ index: 1, reason: 'Not a phone number' }],
      totalRows: 2,
    })

    const started = await api()
      .post(`/api/v1/gateway/bulk-jobs/${id}/start`)
      .expect(202)
    expect(started.body).toEqual({
      id,
      status: 'queued',
      smsBatchId: expect.any(String),
    })

    await api()
      .post(`/api/v1/gateway/bulk-jobs/${id}/rows`)
      .send({ rows: [{ phone: '+15550100124' }] })
      .expect(409, { message: 'Job is not a draft' })

    const paused = await api()
      .post(`/api/v1/gateway/bulk-jobs/${id}/pause`)
      .expect(200)
    expect(paused.body.data.status).toBe('paused')

    await api().post(`/api/v1/gateway/bulk-jobs/${id}/resume`).expect(200)
    await api()
      .post(`/api/v1/gateway/bulk-jobs/${id}/resume`)
      .expect(409, { message: 'Job is not paused' })

    const cancelled = await api()
      .post(`/api/v1/gateway/bulk-jobs/${id}/cancel`)
      .expect(200)
    expect(cancelled.body.data).toEqual(
      expect.objectContaining({ id, status: 'cancelled', cancelledCount: 1 }),
    )
    await api()
      .post(`/api/v1/gateway/bulk-jobs/${id}/pause`)
      .expect(409, { message: 'Job is already finished' })

    const list = await api()
      .get('/api/v1/gateway/bulk-jobs?limit=10')
      .expect(200)
    expect(list.body.data.map((job) => job.id)).toEqual([id])

    const one = await api().get(`/api/v1/gateway/bulk-jobs/${id}`).expect(200)
    expect(one.body.data).toEqual(
      expect.objectContaining({
        messageTemplate: 'Hi {{ name }}',
        unknownVariables: [],
      }),
    )
  })

  it('answers 404 for a job that is not on the account', async () => {
    const other = models.jobs.seed({
      user: new Types.ObjectId(),
      status: 'running',
    })
    await api()
      .get(`/api/v1/gateway/bulk-jobs/${other._id}`)
      .expect(404, { message: 'Job not found' })
    await api()
      .post(`/api/v1/gateway/bulk-jobs/${other._id}/cancel`)
      .expect(404, { message: 'Job not found' })
  })

  it('refuses to start an empty job', async () => {
    const created = await api()
      .post('/api/v1/gateway/bulk-jobs')
      .send({ messageTemplate: 'Hi' })
      .expect(201)
    await api()
      .post(`/api/v1/gateway/bulk-jobs/${created.body.id}/start`)
      .expect(400, { message: 'Job has no valid rows' })
  })
})
