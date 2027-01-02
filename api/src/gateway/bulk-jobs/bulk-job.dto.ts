import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { BULK_JOB_STATUSES } from './bulk-job-state'
import { PaginationMetaDTO } from '../gateway.dto'
import { MAX_ROWS_PER_CALL } from './bulk-job-rows'

export class CreateBulkJobInputDTO {
  @ApiProperty({
    type: String,
    required: false,
    description:
      'Device to send from. When omitted, uses your default device, or the enabled device with the most recent heartbeat.',
  })
  deviceId?: string

  @ApiProperty({
    type: 'integer',
    required: false,
    minimum: 1,
    maximum: 8,
    description:
      'SIM to send from: 1 is SIM 1, 2 is SIM 2. Same rules as sim on POST /gateway/send-sms. Omit it to use the preferred SIM set in the textbee app.',
    example: 1,
  })
  sim?: number

  @ApiProperty({
    type: 'integer',
    required: false,
    deprecated: true,
    minimum: 0,
    maximum: 7,
    description:
      'Older way to choose the SIM, still supported: use sim instead. The same SIM counted from 0. Same rules as simSlotIndex on POST /gateway/send-sms.',
  })
  simSlotIndex?: number

  @ApiProperty({
    type: Number,
    required: false,
    deprecated: true,
    description:
      'Older way to choose the SIM: use sim instead. Same rules as simSubscriptionId on POST /gateway/send-sms. Ignored when sim or simSlotIndex is sent.',
  })
  simSubscriptionId?: number

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Text of every message. Required unless templateId is sent. {{ name }} is replaced with the value of the row variable name. {{ name | there }} uses there when name is empty. Quotes are optional. Empty means the row has no value for name, or an empty or blank one. An empty default, as in {{ name | "" }}, is no default. A variable with no value and no default becomes empty text, or makes the row invalid with strictVariables. The text outside the variables must fit in 9000 bytes, and each filled-in message too.',
    example: 'Hi {{ name }}, your order {{ order_id }} is ready.',
  })
  messageTemplate?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Id of a saved template, from GET /gateway/templates. Send it in place of messageTemplate: the job uses the template text as it is now, and later changes to the template do not change the job. The rows bring the variable values in vars. Sending both gets a 400. The template counts one use when the job is created.',
    example: '6762f0c2a1b2c3d4e5f60718',
  })
  templateId?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'ISO 8601 time to send the messages. Must be in the future when the job is created and when it is started. Omit to send when the job starts.',
    example: '2026-12-24T09:00:00Z',
  })
  scheduledAt?: string

  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description:
      'When true, a row with no value for a template variable without a default, or an empty or blank value, is invalid: it is not stored, sent or billed, and the rows call returns it in invalid with the reason "No value for" and the variable names. When false or omitted, such a variable becomes empty text.',
    example: true,
  })
  strictVariables?: boolean
}

export class CreateBulkJobResponseDTO {
  @ApiProperty({
    type: String,
    description: 'Job id. Use it to add rows and to start the job.',
  })
  id: string

  @ApiProperty({ type: String, enum: ['draft'], example: 'draft' })
  status: string
}

export class BulkJobRowInputDTO {
  @ApiProperty({
    type: String,
    required: true,
    description:
      'Phone number or short code. Spaces, dashes, dots and brackets are removed, and a leading + is kept. Use international format to reach another country.',
    example: '+1 555 010 0123',
  })
  phone: string

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      'Values for the template variables, by variable name. Each value the template uses is text, a number, or true or false, and at most 9000 bytes. Only the variables the template uses are checked and kept. Numbers and true or false are stored as text.',
    example: { name: 'Alice', order_id: 'A-1042' },
  })
  vars?: Record<string, string>
}

export class AddBulkJobRowsInputDTO {
  @ApiProperty({
    type: [BulkJobRowInputDTO],
    required: true,
    minItems: 1,
    maxItems: MAX_ROWS_PER_CALL,
    description: `Recipients, 1 to ${MAX_ROWS_PER_CALL.toLocaleString('en-US')} per call. Send more calls for a longer list.`,
  })
  rows: BulkJobRowInputDTO[]
}

export class BulkJobInvalidRowDTO {
  @ApiProperty({
    type: Number,
    description: 'Position of the row in this call, starting at 0.',
    example: 3,
  })
  index: number

  @ApiProperty({
    type: String,
    description:
      'Why the row was left out: "Phone number is empty", "Not a phone number", "Message is empty", "Message is longer than 9000 bytes", or, with strictVariables, "No value for" and the variable names, such as "No value for name, order_id".',
    example: 'Not a phone number',
  })
  reason: string
}

export class AddBulkJobRowsResponseDTO {
  @ApiProperty({
    type: Number,
    description: 'Rows stored from this call.',
    example: 4998,
  })
  accepted: number

  @ApiProperty({
    type: Number,
    description:
      'Rows left out because the job already has that number, in this call or an earlier one. Numbers are compared in standard form, so +1 555 010 0123 and +15550100123 are the same.',
    example: 1,
  })
  duplicates: number

  @ApiProperty({
    type: [BulkJobInvalidRowDTO],
    description: 'Rows left out, with the reason.',
  })
  invalid: BulkJobInvalidRowDTO[]

  @ApiProperty({
    type: Number,
    description: 'Rows sent to the job so far, over all calls, valid or not.',
    example: 5000,
  })
  totalRows: number
}

export class StartBulkJobResponseDTO {
  @ApiProperty({ type: String })
  id: string

  @ApiProperty({ type: String, enum: ['queued'], example: 'queued' })
  status: string

  @ApiProperty({
    type: String,
    description:
      'The SMS batch that holds the messages. Use it with GET /gateway/messages?smsBatchId=.',
  })
  smsBatchId: string
}

export class BulkJobDTO {
  @ApiProperty({ type: String })
  id: string

  @ApiProperty({
    type: String,
    enum: BULK_JOB_STATUSES,
    description:
      'draft: rows can be added, nothing is sent. A draft not started in 24 hours is deleted. queued: started, the messages are being prepared. running: messages are going out. paused: no new waves go to the phone; messages already handed to the phone still send. completed: every message has a result. cancelled: messages not yet handed to the phone were cancelled. failed: the job stopped, see error.',
    example: 'running',
  })
  status: string

  @ApiProperty({ type: String, description: 'Device the job sends from.' })
  deviceId: string

  @ApiProperty({
    type: Number,
    description: 'Rows sent to the job, valid or not.',
    example: 1200,
  })
  totalRows: number

  @ApiProperty({
    type: Number,
    description: 'Rows that become messages.',
    example: 1180,
  })
  validRows: number

  @ApiProperty({
    type: Number,
    description: 'Rows left out as a repeated number.',
    example: 15,
  })
  duplicateRows: number

  @ApiProperty({
    type: Number,
    description: 'Rows left out as invalid.',
    example: 5,
  })
  invalidRows: number

  @ApiProperty({
    type: Number,
    description:
      'Messages waiting to go out or waiting for a result from the phone.',
    example: 900,
  })
  queuedCount: number

  @ApiProperty({
    type: Number,
    description: 'Messages the phone sent, with no delivery report yet.',
    example: 200,
  })
  sentCount: number

  @ApiProperty({
    type: Number,
    description: 'Messages with a delivery report from the carrier.',
    example: 70,
  })
  deliveredCount: number

  @ApiProperty({
    type: Number,
    description:
      'Messages that failed. For a failed job this includes the rows it did not get to.',
    example: 10,
  })
  failedCount: number

  @ApiProperty({
    type: Number,
    description: 'Messages with no result from the phone in time.',
    example: 0,
  })
  unknownCount: number

  @ApiProperty({
    type: Number,
    description:
      'Messages a cancel stopped before they went to the phone. They do not count against your plan.',
    example: 0,
  })
  cancelledCount: number

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  scheduledAt: string | null

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startedAt: string | null

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Set while the job is paused.',
  })
  pausedAt: string | null

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the job ended, in any final status.',
  })
  completedAt: string | null

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt: string | null

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The SMS batch of the job, set when it starts.',
  })
  smsBatchId: string | null

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Why a failed job stopped.',
  })
  error: string | null
}

export class BulkJobDetailDTO extends BulkJobDTO {
  @ApiProperty({ type: String })
  messageTemplate: string

  @ApiProperty({
    type: [String],
    description:
      'Template variables without a default that no stored row provides. They become empty text.',
    example: ['nickname'],
  })
  unknownVariables: string[]

  @ApiProperty({
    type: Boolean,
    description:
      'True when the job was created with strictVariables: rows that miss a value are invalid.',
  })
  strictVariables: boolean
}

export class BulkJobListResponseDTO {
  @ApiProperty({
    type: [BulkJobDTO],
    description: 'One page of started jobs, newest first. Drafts are not listed.',
  })
  data: BulkJobDTO[]

  @ApiProperty({ type: PaginationMetaDTO, description: 'Pagination info.' })
  meta: PaginationMetaDTO
}

export class BulkJobResponseDTO {
  @ApiProperty({ type: BulkJobDetailDTO })
  data: BulkJobDetailDTO
}
