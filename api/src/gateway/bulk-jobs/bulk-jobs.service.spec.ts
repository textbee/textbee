import { HttpException } from '@nestjs/common'
import { Types } from 'mongoose'
import { bulkJobModels } from '../../../test/bulk-job-fakes'
import {
  BulkJobsService,
  DRAFT_TTL_MS,
  ROWS_KEPT_AFTER_END_MS,
  presentBulkJob,
} from './bulk-jobs.service'
import { BulkWaveControl } from './bulk-wave-control'
import { BULK_JOB_ERRORS } from './bulk-job-state'
import { PARKED } from './bulk-sms-state'

async function failure(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException)
    return {
      status: (error as HttpException).getStatus(),
      body: (error as HttpException).getResponse(),
    }
  }
  throw new Error('expected the call to fail')
}

describe('BulkJobsService', () => {
  const user = { _id: new Types.ObjectId() }
  const otherUser = { _id: new Types.ObjectId() }
  let models: ReturnType<typeof bulkJobModels>
  let queue: { add: jest.Mock; getJob: jest.Mock }
  let gateway: {
    resolveSenderDevice: jest.Mock
    getRecipientsPreview: jest.Mock
  }
  let billing: { canPerformAction: jest.Mock; bulkSendLimitFor: jest.Mock }
  let batchStatus: { refresh: jest.Mock; recompute: jest.Mock }
  let service: BulkJobsService
  let device: Record<string, any>

  beforeEach(() => {
    models = bulkJobModels()
    device = models.devices.seed({
      user: user._id,
      enabled: true,
      appVersionCode: 22,
      simInfo: {
        sims: [{ simSlotIndex: 0, subscriptionId: 1, countryIso: 'us' }],
      },
    })
    queue = {
      add: jest.fn().mockResolvedValue({}),
      getJob: jest.fn().mockResolvedValue(null),
    }
    gateway = {
      resolveSenderDevice: jest.fn(async () => ({ ...device })),
      getRecipientsPreview: jest.fn(() => 'preview'),
    }
    billing = {
      canPerformAction: jest.fn().mockResolvedValue({ overLimit: false }),
      bulkSendLimitFor: jest.fn().mockResolvedValue(-1),
    }
    batchStatus = {
      refresh: jest.fn().mockResolvedValue(undefined),
      recompute: jest.fn().mockResolvedValue(undefined),
    }
    const waves = new BulkWaveControl(
      models.jobs as any,
      models.sms as any,
      queue as any,
      batchStatus as any,
      queue as any,
    )
    service = new BulkJobsService(
      models.jobs as any,
      models.rows as any,
      models.devices as any,
      models.batches as any,
      queue as any,
      gateway as any,
      billing as any,
      batchStatus as any,
      waves,
    )
  })

  const createJob = async (input: Record<string, unknown> = {}) =>
    service.create(
      user,
      { messageTemplate: 'Hi {{ name }}', ...input },
      { source: 'dashboard' },
    )

  const jobRow = (id: string) =>
    models.jobs.rows.find((row) => String(row._id) === id)

  describe('create', () => {
    it('makes a draft that expires in 24 hours', async () => {
      const before = Date.now()
      const created = await createJob({ simSlotIndex: 0 })

      expect(created).toEqual({ id: expect.any(String), status: 'draft' })
      const job = jobRow(created.id)
      expect(job).toEqual(
        expect.objectContaining({
          user: user._id,
          device: device._id,
          simSlotIndex: 0,
          source: 'dashboard',
        }),
      )
      expect(job.expireAt.getTime()).toBeGreaterThanOrEqual(
        before + DRAFT_TTL_MS,
      )
    })

    it('stores the slot of sim', async () => {
      const created = await createJob({ sim: '1' })

      expect(jobRow(created.id).simSlotIndex).toBe(0)
      expect(jobRow(created.id)).not.toHaveProperty('sim')
      await expect(createJob({ sim: 0 })).rejects.toMatchObject({ status: 400 })
    })

    it.each([
      [{ messageTemplate: '' }, 'messageTemplate is required'],
      [{ messageTemplate: { length: 1e9 } }, 'messageTemplate is required'],
      [
        { messageTemplate: 'x'.repeat(9001) },
        expect.stringContaining('messageTemplate is 9001 bytes'),
      ],
      [
        { scheduledAt: 'soon' },
        'Invalid scheduledAt format. Must be a valid ISO 8601 date string.',
      ],
      [
        { scheduledAt: '2020-01-01T00:00:00Z' },
        'scheduledAt must be a future date',
      ],
      [
        {
          messageTemplate: Array.from(
            { length: 101 },
            (_, i) => `{{ v${i} }}`,
          ).join(''),
        },
        'messageTemplate has 101 variables. The limit is 100.',
      ],
      [{ strictVariables: 'yes' }, 'strictVariables must be true or false'],
    ])('refuses %j', async (input, message) => {
      expect(await failure(createJob(input))).toEqual({
        status: 400,
        body: { message },
      })
    })

    it('refuses a disabled device', async () => {
      device.enabled = false
      expect(await failure(createJob())).toEqual({
        status: 400,
        body: { message: 'Device does not exist or is not enabled' },
      })
    })
  })

  describe('addRows', () => {
    it('refuses a value too long for one message, naming its column', async () => {
      const { id } = await createJob()

      const error = await failure(
        service.addRows(user, id, [
          { phone: '+15550100123', vars: { name: 'x'.repeat(1_600_000) } },
        ]),
      )
      expect(error.status).toBe(400)
      expect((error.body as any).message).toBe(
        'rows[0].vars.name is longer than 9000 bytes, the limit for one message',
      )
      expect(models.rows.rows).toHaveLength(0)
    })

    it('accepts columns the template does not use, as before', async () => {
      const { id } = await createJob()

      const result = await service.addRows(user, id, [
        {
          phone: '+15550100123',
          vars: { name: 'Ada', note: 'x'.repeat(50_000), meta: { a: 1 } },
        },
      ])
      expect(result.accepted).toBe(1)
      // Only the template's variable is kept
      expect(models.rows.rows[0].vars).toEqual({ name: 'Ada' })
    })

    it('stores valid rows and reports duplicates and invalid rows', async () => {
      const { id } = await createJob()

      const first = await service.addRows(user, id, [
        { phone: '+1 555 010 0123', vars: { name: 'Ada' } },
        { phone: 'nope' },
        { phone: '+15550100123', vars: { name: 'Ada again' } },
      ])
      expect(first).toEqual({
        accepted: 1,
        duplicates: 1,
        invalid: [{ index: 1, reason: 'Not a phone number' }],
        totalRows: 3,
      })

      // A number from an earlier call is a duplicate too
      const second = await service.addRows(user, id, [
        { phone: '+1 (555) 010-0123', vars: { name: 'Ada' } },
        { phone: '+15550100124', vars: { name: 'Bo' } },
      ])
      expect(second).toEqual({
        accepted: 1,
        duplicates: 1,
        invalid: [],
        totalRows: 5,
      })

      expect(jobRow(id)).toEqual(
        expect.objectContaining({
          totalRows: 5,
          validRows: 2,
          duplicateRows: 2,
          invalidRows: 1,
          variables: ['name'],
        }),
      )
      expect(models.rows.rows.map((row) => row.phone)).toEqual([
        '+15550100123',
        '+15550100124',
      ])
    })

    it('keeps the unknown variables up to date without reading the rows again', async () => {
      const { id } = await createJob({
        messageTemplate: 'Hi {{ name }} {{ city }}',
      })
      expect(jobRow(id).unknownVariables).toEqual(['name', 'city'])

      await service.addRows(user, id, [
        { phone: '+15550100123', vars: { name: 'Ada' } },
      ])

      expect(jobRow(id).unknownVariables).toEqual(['city'])
      expect((await service.get(user, id)).data.unknownVariables).toEqual([
        'city',
      ])
    })

    it('never counts a variable with a default as unknown', async () => {
      const { id } = await createJob({
        messageTemplate: 'Hi {{ name | there }} {{ city }}',
      })
      expect(jobRow(id).unknownVariables).toEqual(['city'])
      expect(jobRow(id).strictVariables).toBeUndefined()
    })

    it('leaves out rows that miss a value with strictVariables', async () => {
      const { id } = await createJob({
        messageTemplate: 'Hi {{ name }} {{ city | here }}',
        strictVariables: true,
      })
      expect(jobRow(id).strictVariables).toBe(true)

      const result = await service.addRows(user, id, [
        { phone: '+15550100123', vars: { name: 'Ada' } },
        { phone: '+15550100124', vars: { name: '' } },
        { phone: '+15550100125' },
      ])

      expect(result).toEqual(
        expect.objectContaining({
          accepted: 1,
          invalid: [
            { index: 1, reason: 'No value for name' },
            { index: 2, reason: 'No value for name' },
          ],
        }),
      )
      expect(jobRow(id)).toEqual(
        expect.objectContaining({ validRows: 1, invalidRows: 2 }),
      )
      expect(models.rows.rows).toHaveLength(1)
      expect((await service.get(user, id)).data.strictVariables).toBe(true)
    })

    it('renders {{ constructor }} as empty text', async () => {
      const { id } = await createJob({
        messageTemplate: 'Hi {{ constructor }}',
      })
      const result = await service.addRows(user, id, [
        { phone: '+15550100123' },
      ])
      // Only "Hi " is left, which is not empty, so the row is accepted
      expect(result.accepted).toBe(1)
    })

    it('holds no more rows than the plan allows in one bulk send', async () => {
      billing.bulkSendLimitFor.mockResolvedValue(2)
      const { id } = await createJob()
      await service.addRows(user, id, [
        { phone: '+15550100123' },
        { phone: '+15550100124' },
      ])

      expect(
        await failure(service.addRows(user, id, [{ phone: '+15550100125' }])),
      ).toEqual({
        status: 400,
        body: {
          message: 'A bulk send holds at most 2 recipients on your plan.',
        },
      })
      expect(jobRow(id).validRows).toBe(2)
      expect(models.rows.rows).toHaveLength(2)
    })

    it('takes a repeat of the last call of a full draft', async () => {
      billing.bulkSendLimitFor.mockResolvedValue(2)
      const { id } = await createJob()
      const rows = [{ phone: '+15550100123' }, { phone: '+15550100124' }]
      await service.addRows(user, id, rows)

      // The answer to the call was lost, so it comes again
      expect(await service.addRows(user, id, rows)).toEqual(
        expect.objectContaining({ accepted: 0, duplicates: 2 }),
      )
      expect(jobRow(id).validRows).toBe(2)
    })

    it('stores a recipient left behind by a call that was never counted', async () => {
      const { id } = await createJob()
      // A call stored this row, then its job update failed
      models.rows.seed({
        job: jobRow(id)._id,
        call: new Types.ObjectId(),
        phone: '+15550100123',
        contactNumber: '+15550100123',
      })

      const result = await service.addRows(user, id, [
        { phone: '+15550100123' },
      ])

      expect(result).toEqual(
        expect.objectContaining({ accepted: 1, duplicates: 0 }),
      )
      expect(models.rows.rows).toHaveLength(1)
      expect(String(models.rows.rows[0].call)).toBe(
        String(jobRow(id).rowCalls[0]),
      )
    })

    it('answers 409 while another rows call of the job runs, and frees the job after', async () => {
      const { id } = await createJob()
      jobRow(id).rowsLock = new Types.ObjectId()

      expect(
        await failure(service.addRows(user, id, [{ phone: '+15550100123' }])),
      ).toEqual({
        status: 409,
        body: { message: BULK_JOB_ERRORS.rowsBusy },
      })

      // A lock left by a call that stopped goes stale
      jobRow(id).rowsLock = Types.ObjectId.createFromTime(
        Math.floor((Date.now() - 6 * 60_000) / 1000),
      )
      await service.addRows(user, id, [{ phone: '+15550100123' }])
      expect(jobRow(id).validRows).toBe(1)
      expect(jobRow(id).rowsLock).toBeUndefined()
    })

    it('stores nothing once another call took its lock', async () => {
      const { id } = await createJob()
      // Another call takes the lock while this one prepares its rows
      jest.spyOn(models.devices, 'findOne').mockImplementationOnce(() => {
        jobRow(id).rowsLock = new Types.ObjectId()
        return { lean: async () => null } as any
      })

      expect(
        await failure(service.addRows(user, id, [{ phone: '+15550100123' }])),
      ).toEqual({
        status: 409,
        body: { message: BULK_JOB_ERRORS.rowsBusy },
      })
      expect(models.rows.rows).toHaveLength(0)
    })

    it('holds at most 100,000 rows when the plan sets no limit', async () => {
      const { id } = await createJob()
      jobRow(id).validRows = 100_000
      expect(
        await failure(service.addRows(user, id, [{ phone: '+15550100123' }])),
      ).toEqual({
        status: 400,
        body: { message: 'A bulk send holds at most 100,000 recipients.' },
      })
    })

    it('takes 1 to 5,000 rows a call', async () => {
      const { id } = await createJob()
      expect(await failure(service.addRows(user, id, []))).toEqual({
        status: 400,
        body: { message: 'rows must hold 1 to 5000 rows' },
      })
      expect(
        (
          await failure(
            service.addRows(user, id, new Array(5001).fill({ phone: '1' })),
          )
        ).status,
      ).toBe(400)
    })

    it('answers 404 for a job of another account', async () => {
      const { id } = await createJob()
      expect(
        await failure(
          service.addRows(otherUser, id, [{ phone: '+15550100123' }]),
        ),
      ).toEqual({
        status: 404,
        body: { message: 'Job not found' },
      })
    })

    it('answers 409 once the job started', async () => {
      const { id } = await createJob()
      jobRow(id).status = 'queued'
      expect(
        await failure(service.addRows(user, id, [{ phone: '+15550100123' }])),
      ).toEqual({
        status: 409,
        body: { message: 'Job is not a draft' },
      })
    })
  })

  describe('start', () => {
    const draftWithRows = async (count = 2) => {
      const { id } = await createJob()
      await service.addRows(
        user,
        id,
        Array.from({ length: count }, (_, i) => ({
          phone: `+1555010${1000 + i}`,
          vars: { name: `n${i}` },
        })),
      )
      return id
    }

    it('checks the plan against the valid rows, makes the batch and queues the job', async () => {
      const id = await draftWithRows(3)

      const started = await service.start(user, id)

      expect(billing.canPerformAction).toHaveBeenCalledWith(
        String(user._id),
        'bulk_send_sms',
        3,
        0,
      )
      const job = jobRow(id)
      expect(started).toEqual({
        id,
        status: 'queued',
        smsBatchId: String(job.smsBatch),
      })
      expect(job.status).toBe('queued')
      expect(job.expireAt).toBeUndefined()
      const [batch] = models.batches.rows
      expect(batch).toEqual(
        expect.objectContaining({
          user: user._id,
          recipientCount: 3,
          status: 'processing',
          message: 'Hi {{ name }}',
          source: 'dashboard',
        }),
      )
      expect(queue.add).toHaveBeenCalledWith(
        'materialize',
        { jobId: id, chain: 0, after: 'first' },
        expect.objectContaining({ jobId: `${id}:0:first` }),
      )
      // Rows of an active job never expire, however long it is paused
      for (const row of models.rows.rows) {
        expect(row.expireAt).toBeUndefined()
      }
    })

    it('counts rows other started jobs have not stored yet as used', async () => {
      const id = await draftWithRows(3)
      models.jobs.seed({
        user: user._id,
        status: 'running',
        validRows: 10,
        queuedRows: 4,
        messageTemplate: 'Hi',
      })
      // Stored in full: its messages count as usage already
      models.jobs.seed({
        user: user._id,
        status: 'running',
        validRows: 10,
        queuedRows: 10,
        materializedAt: new Date(),
        messageTemplate: 'Hi',
      })
      models.jobs.seed({
        user: otherUser._id,
        status: 'queued',
        validRows: 50,
        messageTemplate: 'Hi',
      })

      await service.start(user, id)

      expect(billing.canPerformAction).toHaveBeenLastCalledWith(
        String(user._id),
        'bulk_send_sms',
        3,
        6,
      )
    })

    it('does not start when rows were counted after the plan check', async () => {
      const id = await draftWithRows(2)
      // A rows call lands while start checks the plan
      billing.canPerformAction.mockImplementation(async () => {
        await service.addRows(user, id, [
          { phone: '+15550109999', vars: { name: 'late' } },
        ])
        return { overLimit: false }
      })

      expect(await failure(service.start(user, id))).toEqual({
        status: 409,
        body: {
          message:
            'Rows were added while the job was starting. Start it again.',
        },
      })
      expect(jobRow(id).status).toBe('draft')
      expect(models.batches.rows).toHaveLength(0)

      // Started again, the plan check sees every row
      billing.canPerformAction.mockResolvedValue({ overLimit: false })
      await service.start(user, id)
      expect(billing.canPerformAction).toHaveBeenLastCalledWith(
        String(user._id),
        'bulk_send_sms',
        3,
        0,
      )
    })

    it('drops the rows of a call that lost the race with start', async () => {
      const id = await draftWithRows(2)
      // The call reads the draft, then start wins before the call is counted
      const findOneAndUpdate = models.jobs.findOneAndUpdate.bind(models.jobs)
      let started = false
      jest
        .spyOn(models.jobs, 'findOneAndUpdate')
        .mockImplementation((filter: any, update: any, options: any) => {
          if (!started && update.$push) {
            started = true
            jobRow(id).status = 'queued'
          }
          return findOneAndUpdate(filter, update, options)
        })

      expect(
        await failure(
          service.addRows(user, id, [
            { phone: '+15550109999', vars: { name: 'x' } },
          ]),
        ),
      ).toEqual({ status: 409, body: { message: 'Job is not a draft' } })
      expect(models.rows.rows.map((row) => row.phone)).not.toContain(
        '+15550109999',
      )
      expect(jobRow(id).rowCalls).toHaveLength(1)
    })

    it('fails the job when its device moved to another account', async () => {
      const id = await draftWithRows()
      device.user = new Types.ObjectId()

      expect(await failure(service.start(user, id))).toEqual({
        status: 400,
        body: { message: 'The device is no longer on this account' },
      })
      expect(jobRow(id)).toEqual(
        expect.objectContaining({
          status: 'failed',
          error: 'The device is no longer on this account',
        }),
      )
    })

    it('refuses a job with no valid rows', async () => {
      const { id } = await createJob()
      expect(await failure(service.start(user, id))).toEqual({
        status: 400,
        body: { message: 'Job has no valid rows' },
      })
    })

    it('keeps the draft when the plan limit refuses it', async () => {
      const id = await draftWithRows()
      billing.canPerformAction.mockRejectedValue(
        new HttpException({ message: 'over', hasReachedLimit: true }, 429),
      )

      expect((await failure(service.start(user, id))).status).toBe(429)
      expect(jobRow(id).status).toBe('draft')
      expect(models.batches.rows).toHaveLength(0)
      expect(queue.add).not.toHaveBeenCalled()
    })

    it('starts a job once', async () => {
      const id = await draftWithRows()
      await service.start(user, id)
      expect(await failure(service.start(user, id))).toEqual({
        status: 409,
        body: { message: 'Job is not a draft' },
      })
    })

    it('marks the job failed when the queue refuses it', async () => {
      const id = await draftWithRows()
      queue.add.mockRejectedValue(new Error('redis down'))

      expect((await failure(service.start(user, id))).status).toBe(500)
      expect(jobRow(id)).toEqual(
        expect.objectContaining({
          status: 'failed',
          error: 'Failed to queue the job: redis down',
        }),
      )
    })

    it('cancels the never pushed messages of a failed job, with its error', async () => {
      const batchId = new Types.ObjectId()
      const job = models.jobs.seed({
        user: user._id,
        status: 'running',
        smsBatch: batchId,
        messageTemplate: 'Hi',
      })
      models.sms.seed({ smsBatch: batchId, status: 'pending' })
      models.sms.seed({ smsBatch: batchId, status: 'dispatched' })

      await service.fail(job._id, 'Device gone')

      expect(models.sms.rows.map((row) => row.status)).toEqual([
        'cancelled',
        'dispatched',
      ])
      expect(models.sms.rows[0].errorMessage).toBe('Device gone')
      expect(models.sms.rows[1].errorMessage).toBeUndefined()
    })
  })

  describe('pause, resume and cancel', () => {
    const runningJob = (fields: Record<string, unknown> = {}) =>
      models.jobs.seed({
        user: user._id,
        status: 'running',
        validRows: 4,
        queuedRows: 4,
        messageTemplate: 'Hi',
        ...fields,
      })

    it('parks the messages that wait for a claim, and still pauses when that fails', async () => {
      const park = jest.spyOn(BulkWaveControl.prototype, 'parkLeft')
      const id = String(runningJob({ smsBatch: new Types.ObjectId() })._id)
      park.mockRejectedValueOnce(new Error('down'))
      const paused = await service.pause(user, id)
      expect(paused.data.status).toBe('paused')
      expect(park).toHaveBeenCalledWith(jobRow(id)._id, jobRow(id).smsBatch)
      park.mockRestore()
    })

    it('pauses a running job and queues its parked messages on resume', async () => {
      const job = runningJob()
      const id = String(job._id)

      const paused = await service.pause(user, id)
      expect(paused.data.status).toBe('paused')
      expect(jobRow(id).statusBeforePause).toBe('running')

      // Pausing again changes nothing
      const pausedAt = jobRow(id).pausedAt
      await service.pause(user, id)
      expect(jobRow(id).pausedAt).toBe(pausedAt)

      const resumed = await service.resume(user, id)
      expect(resumed.data.status).toBe('running')
      expect(jobRow(id).pausedAt).toBeUndefined()
      expect(queue.add).toHaveBeenCalledWith(
        'unpark',
        { jobId: id },
        expect.objectContaining({
          jobId: expect.stringContaining(`${id}:unpark:`),
        }),
      )
      // A new chain starts at the cursor; chunks of the old one stop
      expect(jobRow(id).chain).toBe(1)
      expect(queue.add).toHaveBeenCalledWith(
        'materialize',
        { jobId: id, chain: 1, after: 'first' },
        expect.objectContaining({ jobId: `${id}:1:first` }),
      )
    })

    it.each([
      ['pause', 'draft', 'Job has not started'],
      ['pause', 'completed', 'Job is already finished'],
      ['resume', 'running', 'Job is not paused'],
      ['resume', 'failed', 'Job is already finished'],
      ['cancel', 'cancelled', 'Job is already finished'],
    ] as const)(
      '%s on a %s job answers 409',
      async (action, status, message) => {
        const job = runningJob({ status })
        expect(await failure(service[action](user, String(job._id)))).toEqual({
          status: 409,
          body: { message },
        })
      },
    )

    it('answers 404 for a job of another account', async () => {
      const job = runningJob()
      expect(
        (await failure(service.cancel(otherUser, String(job._id)))).status,
      ).toBe(404)
      expect((await failure(service.get(user, 'not-an-id'))).status).toBe(404)
    })

    it('cancels the messages no push took and leaves the rest', async () => {
      const batchId = new Types.ObjectId()
      const job = runningJob({ smsBatch: batchId })
      models.sms.seed(
        { smsBatch: batchId, status: 'pending' },
        { smsBatch: batchId, status: 'pending', 'metadata.pushJob': 'run' },
        { smsBatch: batchId, status: 'dispatched' },
        { smsBatch: new Types.ObjectId(), status: 'pending' },
      )
      models.rows.seed({ job: job._id, phone: '1' })

      const result = await service.cancel(user, String(job._id))

      expect(result.data.status).toBe('cancelled')
      expect(models.sms.rows.map((row) => row.status)).toEqual([
        'cancelled',
        'pending',
        'dispatched',
        'pending',
      ])
      expect(batchStatus.recompute).toHaveBeenCalledWith([batchId])
      const keptUntil = models.rows.rows[0].expireAt.getTime()
      expect(keptUntil).toBeGreaterThan(
        Date.now() + ROWS_KEPT_AFTER_END_MS - 60_000,
      )
    })
  })

  describe('reading jobs', () => {
    it('lists started jobs newest first, without drafts', async () => {
      const old = models.jobs.seed({
        user: user._id,
        status: 'completed',
        createdAt: new Date(1000),
      })
      const recent = models.jobs.seed({
        user: user._id,
        status: 'running',
        createdAt: new Date(2000),
      })
      models.jobs.seed({
        user: user._id,
        status: 'draft',
        createdAt: new Date(3000),
      })
      models.jobs.seed({
        user: otherUser._id,
        status: 'running',
        createdAt: new Date(4000),
      })

      const { data } = await service.list(user, { limit: '10' })

      expect(data.map((job) => job.id)).toEqual([
        String(recent._id),
        String(old._id),
      ])
    })

    describe('paging and status filter', () => {
      const seedJobs = (count: number, status = 'completed') =>
        Array.from({ length: count }, (_, i) =>
          models.jobs.seed({
            user: user._id,
            status,
            createdAt: new Date(1000 + i),
          }),
        )

      it('keeps the old default: 10 jobs, page 1, and adds meta', async () => {
        seedJobs(12)
        const res = await service.list(user)
        expect(res.data).toHaveLength(10)
        expect(res.meta).toEqual({ page: 1, limit: 10, total: 12, totalPages: 2 })
      })

      it('returns the next page and an empty page past the end', async () => {
        const jobs = seedJobs(12)
        const second = await service.list(user, { page: '2' })
        expect(second.data.map((j) => j.id)).toEqual([
          String(jobs[1]._id),
          String(jobs[0]._id),
        ])
        const past = await service.list(user, { page: '9' })
        expect(past.data).toEqual([])
        expect(past.meta.total).toBe(12)
      })

      it('caps the page size at 100 and ignores a bad page', async () => {
        seedJobs(3)
        const res = await service.list(user, { limit: '500', page: 'x' })
        expect(res.meta).toMatchObject({ page: 1, limit: 100, totalPages: 1 })
      })

      it('filters by status and counts only that status', async () => {
        seedJobs(2, 'completed')
        seedJobs(1, 'paused')
        models.jobs.seed({ user: user._id, status: 'draft' })
        const res = await service.list(user, { status: 'paused' })
        expect(res.data).toHaveLength(1)
        expect(res.meta.total).toBe(1)
      })

      it('reads only a whole positive number as the page', async () => {
        seedJobs(12)
        for (const page of ['2oops', '2.5', '-1', '0', '']) {
          expect((await service.list(user, { page })).meta.page).toBe(1)
        }
        expect((await service.list(user, { page: '2' })).meta.page).toBe(2)
      })

      it('rejects a page above the maximum with a 400', async () => {
        await expect(
          service.list(user, { page: '10001' }),
        ).rejects.toMatchObject({ status: 400 })
        await expect(
          service.list(user, { page: '99999999999999999999' }),
        ).rejects.toMatchObject({ status: 400 })
        expect((await service.list(user, { page: '10000' })).data).toEqual([])
      })

      it('rejects an unknown status and draft', async () => {
        await expect(service.list(user, { status: 'nope' })).rejects.toBeInstanceOf(
          HttpException,
        )
        await expect(service.list(user, { status: 'draft' })).rejects.toBeInstanceOf(
          HttpException,
        )
      })
    })

    it('counts messages with no result yet as queued when batch counts lag', async () => {
      const batch = models.batches.seed({
        status: 'processing',
        pendingCount: 0,
        dispatchedCount: 0,
        sentCount: 20,
        failureCount: 0,
      })
      const job = models.jobs.seed({
        user: user._id,
        status: 'paused',
        validRows: 300,
        queuedRows: 300,
        smsBatch: batch._id,
      })
      const { data } = await service.get(user, String(job._id))
      expect(data.queuedCount).toBe(280)
      expect(data.sentCount).toBe(20)
    })

    it('completes a job once every message has a result', async () => {
      const batch = models.batches.seed({
        status: 'partial_success',
        pendingCount: 0,
        dispatchedCount: 0,
        sentCount: 2,
        failureCount: 1,
        completedAt: new Date(5000),
      })
      const job = models.jobs.seed({
        user: user._id,
        status: 'running',
        validRows: 3,
        queuedRows: 3,
        smsBatch: batch._id,
        materializedAt: new Date(),
        messageTemplate: 'Hi {{ name }} {{ nickname }}',
        variables: ['name'],
        unknownVariables: ['nickname'],
      })

      const { data } = await service.get(user, String(job._id))

      expect(data).toEqual(
        expect.objectContaining({
          status: 'completed',
          sentCount: 2,
          failedCount: 1,
          queuedCount: 0,
          completedAt: new Date(5000),
          unknownVariables: ['nickname'],
        }),
      )
    })

    it('keeps a job running while its rows are still being queued', async () => {
      const batch = models.batches.seed({
        status: 'completed',
        pendingCount: 0,
      })
      const job = models.jobs.seed({
        user: user._id,
        status: 'running',
        validRows: 1000,
        queuedRows: 500,
        smsBatch: batch._id,
        messageTemplate: 'Hi',
      })

      const { data } = await service.get(user, String(job._id))

      expect(data.status).toBe('running')
      // No message has a result, so all 1000 rows are still queued
      expect(data.queuedCount).toBe(1000)
    })

    it('queues the next chunk of a job whose chunk chain was lost', async () => {
      const cursor = new Types.ObjectId()
      const stale = models.jobs.seed({
        user: user._id,
        status: 'running',
        cursor,
        messageTemplate: 'Hi',
        updatedAt: new Date(Date.now() - 11 * 60_000),
      })
      models.jobs.seed({
        user: user._id,
        status: 'running',
        messageTemplate: 'Hi',
        updatedAt: new Date(),
      })

      expect(await service.recoverStalled()).toBe(1)
      expect(queue.add).toHaveBeenCalledTimes(1)
      expect(queue.add).toHaveBeenCalledWith(
        'materialize',
        { jobId: String(stale._id), chain: 0, after: String(cursor) },
        expect.objectContaining({ jobId: `${stale._id}:0:${cursor}` }),
      )
    })

    it('goes through every stalled job, oldest first, a page at a time', async () => {
      for (const minutes of [30, 50, 20, 40, 60]) {
        models.jobs.seed({
          user: user._id,
          status: 'queued',
          messageTemplate: 'Hi',
          note: minutes,
          updatedAt: new Date(Date.now() - minutes * 60_000),
        })
      }

      expect(await service.recoverStalled(2)).toBe(5)
      const order = queue.add.mock.calls.map(
        ([, data]) =>
          models.jobs.rows.find((row) => String(row._id) === data.jobId)!.note,
      )
      expect(order).toEqual([60, 50, 40, 30, 20])
    })

    it('queues the parked messages of a job no longer paused', async () => {
      const batchId = new Types.ObjectId()
      const job = models.jobs.seed({
        user: user._id,
        status: 'running',
        smsBatch: batchId,
        materializedAt: new Date(),
        messageTemplate: 'Hi',
        updatedAt: new Date(Date.now() - 11 * 60_000),
      })
      job.hasParked = true
      // Read from the job, never from its messages
      const smsFind = jest.spyOn(models.sms, 'find')
      const smsFindOne = jest.spyOn(models.sms, 'findOne')

      expect(await service.recoverStalled()).toBe(1)
      expect(smsFind).not.toHaveBeenCalled()
      expect(smsFindOne).not.toHaveBeenCalled()
      expect(queue.add).toHaveBeenCalledWith(
        'unpark',
        { jobId: String(job._id) },
        expect.anything(),
      )
    })

    it('counts the messages again before it completes a job', async () => {
      const batch = models.batches.seed({
        status: 'completed',
        pendingCount: 0,
        dispatchedCount: 0,
      })
      const job = models.jobs.seed({
        user: user._id,
        status: 'running',
        smsBatch: batch._id,
        materializedAt: new Date(),
        messageTemplate: 'Hi',
      })
      // The last chunk's message is not in the old rollup
      batchStatus.recompute.mockImplementation(async () => {
        Object.assign(batch, { status: 'processing', pendingCount: 1 })
      })

      const { data } = await service.get(user, String(job._id))

      expect(batchStatus.recompute).toHaveBeenCalledWith([batch._id])
      expect(data.status).toBe('running')
      expect(data.queuedCount).toBe(1)
      expect(jobRow(String(job._id)).status).toBe('running')
    })

    it('ends parked messages a failed cancel sweep left behind', async () => {
      const batchId = new Types.ObjectId()
      const job = models.jobs.seed({
        user: user._id,
        status: 'cancelled',
        smsBatch: batchId,
        messageTemplate: 'Hi',
        updatedAt: new Date(Date.now() - 11 * 60_000),
      })
      job.hasParked = true
      models.sms.seed({ smsBatch: batchId, status: 'pending', [PARKED]: true })

      expect(await service.recoverStalled()).toBe(1)

      expect(models.sms.rows[0].status).toBe('cancelled')
      expect(job.hasParked).toBeUndefined()
      expect(queue.add).not.toHaveBeenCalled()
    })

    it('lets an old chunk fail nothing once a resume moved the job on', async () => {
      const cursor = new Types.ObjectId()
      const job = models.jobs.seed({
        user: user._id,
        status: 'running',
        chain: 1,
        cursor,
        messageTemplate: 'Hi',
      })

      await service.fail(job._id, 'old', { chain: 0, after: String(cursor) })
      await service.fail(job._id, 'old', { chain: 1, after: 'first' })
      expect(job.status).toBe('running')

      await service.fail(job._id, 'current', {
        chain: 1,
        after: String(cursor),
      })
      expect(job.status).toBe('failed')
    })

    it('fails a first-chain chunk of a job that never set a chain', async () => {
      const job = models.jobs.seed({
        user: user._id,
        status: 'queued',
        messageTemplate: 'Hi',
      })
      await service.fail(job._id, 'x', { chain: 0, after: 'first' })
      expect(job.status).toBe('failed')
    })

    it('keeps the cleanup flag of a failed job whose sweep fails, and goes on', async () => {
      const stuck = models.jobs.seed({
        user: user._id,
        status: 'failed',
        error: 'x',
        smsBatch: new Types.ObjectId(),
        messageTemplate: 'Hi',
        updatedAt: new Date(Date.now() - 30 * 60_000),
      })
      stuck.hasParked = true
      const next = models.jobs.seed({
        user: user._id,
        status: 'cancelled',
        smsBatch: new Types.ObjectId(),
        messageTemplate: 'Hi',
        updatedAt: new Date(Date.now() - 20 * 60_000),
      })
      next.hasParked = true
      const row = models.rows.seed({ job: next._id, contactNumber: '+1' })
      jest
        .spyOn(models.sms, 'updateMany')
        .mockRejectedValueOnce(new Error('down'))

      expect(await service.recoverStalled()).toBe(1)

      expect(stuck.hasParked).toBe(true)
      // The swept job's rows get their 7 day expiry
      expect(row.expireAt).toBeInstanceOf(Date)
      // Moved back, so it does not hold the oldest page
      expect(stuck.updatedAt.getTime()).toBeGreaterThan(Date.now() - 60_000)
      expect(next.hasParked).toBeUndefined()
    })

    it('writes the failure reason to the batch again in the sweep', async () => {
      const batch = models.batches.seed({ status: 'processing' })
      const job = models.jobs.seed({
        user: user._id,
        status: 'failed',
        error: 'Device gone',
        smsBatch: batch._id,
        messageTemplate: 'Hi',
        updatedAt: new Date(Date.now() - 30 * 60_000),
      })
      job.hasParked = true

      await service.recoverStalled()

      expect(models.batches.rows[0].error).toBe('Device gone')
    })

    it('marks a cancelled job for the cleanup sweep even when nothing parked', async () => {
      const id = await createJob().then(async ({ id }) => {
        await service.addRows(user, id, [{ phone: '+15550100123' }])
        await service.start(user, id)
        return id
      })

      await service.cancel(user, id)

      expect(jobRow(id).hasParked).toBe(true)
    })

    it('queues a chunk again when a failed record holds its id', async () => {
      const failed = {
        isFailed: jest.fn().mockResolvedValue(true),
        remove: jest.fn().mockResolvedValue(undefined),
      }
      queue.getJob.mockResolvedValue(failed)
      models.jobs.seed({
        user: user._id,
        status: 'running',
        messageTemplate: 'Hi',
        updatedAt: new Date(Date.now() - 11 * 60_000),
      })

      await service.recoverStalled()

      expect(failed.remove).toHaveBeenCalled()
      expect(queue.add).toHaveBeenCalledTimes(1)
    })

    it('settles finished jobs from the sweep', async () => {
      const batch = models.batches.seed({
        status: 'completed',
        pendingCount: 0,
        dispatchedCount: 0,
      })
      models.jobs.seed({
        user: user._id,
        status: 'running',
        smsBatch: batch._id,
        materializedAt: new Date(),
        messageTemplate: 'Hi',
      })
      expect(await service.settleRunning()).toBe(1)
      expect(models.jobs.rows[0].status).toBe('completed')
    })

    it('settles a finished job behind a full page of sending jobs', async () => {
      const sending = models.batches.seed({
        status: 'processing',
        pendingCount: 3,
      })
      const done = models.batches.seed({ status: 'completed', pendingCount: 0 })
      for (const batch of [sending, sending, done]) {
        models.jobs.seed({
          user: user._id,
          status: 'running',
          smsBatch: batch._id,
          materializedAt: new Date(),
          messageTemplate: 'Hi',
        })
      }

      expect(await service.settleRunning(2)).toBe(1)
      expect(models.jobs.rows[2].status).toBe('completed')
    })

    it('returns the completed job when its row expiry write fails', async () => {
      const batch = models.batches.seed({
        status: 'completed',
        pendingCount: 0,
      })
      const job = models.jobs.seed({
        user: user._id,
        status: 'running',
        smsBatch: batch._id,
        materializedAt: new Date(),
        messageTemplate: 'Hi',
      })
      jest
        .spyOn(models.rows, 'updateMany')
        .mockRejectedValueOnce(new Error('down'))

      const [settled] = await (service as any).settle(
        [job],
        new Map([[String(batch._id), batch]]),
      )
      expect(settled.status).toBe('completed')
    })
  })
})

describe('presentBulkJob', () => {
  const base = {
    _id: new Types.ObjectId(),
    validRows: 10,
    queuedRows: 6,
    messageTemplate: 'x',
  }

  it('counts rows not yet queued as cancelled on a cancelled job', () => {
    const job = presentBulkJob(
      { ...base, status: 'cancelled' },
      { cancelledCount: 2, sentCount: 4 },
    )
    expect(job).toEqual(
      expect.objectContaining({
        cancelledCount: 6,
        queuedCount: 0,
        sentCount: 4,
      }),
    )
  })

  it('counts rows that never reached the device as cancelled on a failed job', () => {
    const job = presentBulkJob(
      { ...base, status: 'failed' },
      { failureCount: 1, sentCount: 5 },
    )
    expect(job.failedCount).toBe(1)
    expect(job.cancelledCount).toBe(4)
  })

  it('counts a chunk cut short by a failure once', () => {
    // 500 rows became messages, and the job failed before its cursor moved
    const job = presentBulkJob(
      { ...base, validRows: 1000, queuedRows: 0, status: 'failed' },
      { cancelledCount: 500 },
    )
    expect(job.cancelledCount).toBe(1000)
    expect(job.failedCount).toBe(0)
  })

  it('counts waiting messages and rows not yet queued as queued on an active job', () => {
    expect(
      presentBulkJob(
        { ...base, status: 'paused' },
        { pendingCount: 2, dispatchedCount: 1, sentCount: 4 },
      ).queuedCount,
    ).toBe(7)
  })
})
