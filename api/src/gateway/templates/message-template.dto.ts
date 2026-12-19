import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { MAX_BODY_LENGTH, MAX_NAME_LENGTH } from './message-templates.service'
import { PaginationMetaDTO } from '../gateway.dto'

const NAME_DESCRIPTION = `Name of the template, 1 to ${MAX_NAME_LENGTH} characters after spaces at the start and end are removed. Each name is used once per account.`
const BODY_DESCRIPTION = `Text of the template, 1 to ${MAX_BODY_LENGTH.toLocaleString('en-US')} characters. {{ name }} is a variable: a send fills it with the value of name from variables, or from the row vars of a bulk job. {{ name | there }} uses there when name is empty. Quotes are optional: {{ name | "there" }} is the same, and quotes keep spaces at the ends. Empty means missing, empty or blank. An empty default, as in {{ name | "" }}, is no default. A variable with no value and no default becomes empty text.`

export class CreateMessageTemplateInputDTO {
  @ApiProperty({
    type: String,
    required: true,
    minLength: 1,
    maxLength: MAX_NAME_LENGTH,
    description: NAME_DESCRIPTION,
    example: 'Order ready',
  })
  name: string

  @ApiProperty({
    type: String,
    required: true,
    minLength: 1,
    maxLength: MAX_BODY_LENGTH,
    description: BODY_DESCRIPTION,
    example: 'Hi {{ name }}, your order {{ order_id }} is ready for pickup.',
  })
  body: string
}

export class UpdateMessageTemplateInputDTO {
  @ApiPropertyOptional({
    type: String,
    minLength: 1,
    maxLength: MAX_NAME_LENGTH,
    description: `${NAME_DESCRIPTION} Omit it to keep the name.`,
    example: 'Order ready',
  })
  name?: string

  @ApiPropertyOptional({
    type: String,
    minLength: 1,
    maxLength: MAX_BODY_LENGTH,
    description: `${BODY_DESCRIPTION} Omit it to keep the text.`,
    example: 'Hi {{ name }}, order {{ order_id }} is ready.',
  })
  body?: string
}

export class MessageTemplateDTO {
  @ApiProperty({
    type: String,
    description: 'Template id. Send it as templateId.',
  })
  id: string

  @ApiProperty({ type: String, description: 'Name of the template.' })
  name: string

  @ApiProperty({ type: String, description: 'Text of the template.' })
  body: string

  @ApiProperty({
    type: [String],
    description:
      'Variable names in the text, in order of first use, each once. Names only, without defaults.',
    example: ['name', 'order_id'],
  })
  variables: string[]

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'When a send or bulk job last used the template. Null when it was never used.',
  })
  lastUsedAt: string | null

  @ApiProperty({
    type: Number,
    description: 'How many sends and bulk jobs used the template.',
    example: 12,
  })
  useCount: number

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: string

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt: string
}

export class MessageTemplateListResponseDTO {
  @ApiProperty({
    type: [MessageTemplateDTO],
    description:
      'One page of your templates. The last used come first, templates never used come after, and equal ones sort by name with case ignored.',
  })
  data: MessageTemplateDTO[]

  @ApiProperty({
    type: PaginationMetaDTO,
    description:
      'Paging totals: page and limit as used, total templates that match (all of them without search), and totalPages.',
  })
  meta: PaginationMetaDTO
}

export class MessageTemplateResponseDTO {
  @ApiProperty({ type: MessageTemplateDTO })
  data: MessageTemplateDTO
}
