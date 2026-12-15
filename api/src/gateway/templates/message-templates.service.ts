import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import { cellText } from '../bulk-jobs/bulk-job-rows'
import {
  MAX_TEMPLATE_VARIABLES,
  renderTemplate,
  templateVariables,
  TemplateVars,
} from '../bulk-jobs/bulk-template'
import { MAX_MESSAGE_BYTES } from '../message-size'
import { MessageTemplate } from './message-template.schema'

export const MAX_TEMPLATES = 100
export const MAX_NAME_LENGTH = 60
export const MAX_BODY_LENGTH = 1600

export const TEMPLATE_ERRORS = {
  notFound: 'Template not found',
  nameTaken: 'A template with this name already exists',
  limitReached: `Template limit reached (${MAX_TEMPLATES})`,
  both: 'Send either message or templateId, not both',
  name: `name must be 1 to ${MAX_NAME_LENGTH} characters`,
  body: `body must be 1 to ${MAX_BODY_LENGTH.toLocaleString('en-US')} characters`,
  variables: 'variables must be an object of text values',
  variableCount: `variables holds at most ${MAX_TEMPLATE_VARIABLES} values`,
  variableLength: `Each value in variables must be at most ${MAX_MESSAGE_BYTES} characters`,
  tooLong: `The message with these variables is longer than ${MAX_MESSAGE_BYTES} bytes`,
  noChange: 'Send name or body',
} as const

function fail(message: string, status: HttpStatus): never {
  throw new HttpException({ message }, status)
}

function isDuplicateKey(error: any) {
  return error?.code === 11000
}

function cleanName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > MAX_NAME_LENGTH) {
    fail(TEMPLATE_ERRORS.name, HttpStatus.BAD_REQUEST)
  }
  return name
}

function cleanBody(value: unknown): string {
  const body = typeof value === 'string' ? value : ''
  if (!body.trim() || body.length > MAX_BODY_LENGTH) {
    fail(TEMPLATE_ERRORS.body, HttpStatus.BAD_REQUEST)
  }
  return body
}

/** Given when not absent: null, undefined and empty text count as absent. */
function given(value: unknown) {
  return value != null && value !== ''
}

export function presentTemplate(template: any) {
  return {
    id: String(template._id),
    name: template.name,
    body: template.body,
    variables: templateVariables(template.body),
    lastUsedAt: template.lastUsedAt ?? null,
    useCount: template.useCount ?? 0,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  }
}

/**
 * Values for the template's variables, each as text. Text, numbers, true,
 * false and null only, each value and the count capped, so a send can never
 * build a huge message before the size check.
 */
function variableValues(body: string, input: unknown): TemplateVars {
  if (input == null) return {}
  if (typeof input !== 'object' || Array.isArray(input)) {
    fail(TEMPLATE_ERRORS.variables, HttpStatus.BAD_REQUEST)
  }
  const entries = Object.entries(input)
  if (entries.length > MAX_TEMPLATE_VARIABLES) {
    fail(TEMPLATE_ERRORS.variableCount, HttpStatus.BAD_REQUEST)
  }
  for (const [, value] of entries) {
    if (value != null && cellText(value) === undefined) {
      fail(TEMPLATE_ERRORS.variables, HttpStatus.BAD_REQUEST)
    }
    if (typeof value === 'string' && value.length > MAX_MESSAGE_BYTES) {
      fail(TEMPLATE_ERRORS.variableLength, HttpStatus.BAD_REQUEST)
    }
  }
  const vars: TemplateVars = {}
  for (const name of templateVariables(body)) {
    if (Object.hasOwn(input, name)) vars[name] = cellText(input[name]) ?? ''
  }
  return vars
}

/**
 * Throws when the filled-in text would pass the message limit, before it is
 * built. A character is at least one byte, so a longer text never fits.
 */
function assertRenderedLengthFits(body: string, vars: TemplateVars) {
  const literal = renderTemplate(body, {}).length
  let length = literal
  for (const name of Object.keys(vars)) {
    if (!vars[name]) continue
    // Uses of this variable: each one-character value adds one. The body
    // has at most 1,600 characters, so this stays small.
    const uses = renderTemplate(body, { [name]: 'x' }).length - literal
    length += vars[name].length * uses
  }
  if (length > MAX_MESSAGE_BYTES) {
    fail(TEMPLATE_ERRORS.tooLong, HttpStatus.BAD_REQUEST)
  }
}

@Injectable()
export class MessageTemplatesService {
  constructor(
    @InjectModel(MessageTemplate.name)
    private templateModel: Model<MessageTemplate>,
  ) {}

  /** The user's template, or 404 for any other id. */
  async findOwn(user: any, id: unknown) {
    if (typeof id !== 'string' || !Types.ObjectId.isValid(id)) {
      fail(TEMPLATE_ERRORS.notFound, HttpStatus.NOT_FOUND)
    }
    const template: any = await this.templateModel
      .findOne({ _id: new Types.ObjectId(id), user: user._id })
      .lean()
    if (!template) fail(TEMPLATE_ERRORS.notFound, HttpStatus.NOT_FOUND)
    return template
  }

  async list(user: any) {
    const templates: any[] = await this.templateModel
      .find({ user: user._id }, null, { limit: MAX_TEMPLATES * 2 })
      .lean()
    // Last used first, never used after, then by name
    templates.sort((a, b) => {
      const at = a.lastUsedAt ? new Date(a.lastUsedAt).getTime() : -1
      const bt = b.lastUsedAt ? new Date(b.lastUsedAt).getTime() : -1
      if (at !== bt) return bt - at
      return String(a.name).localeCompare(String(b.name))
    })
    return { data: templates.map(presentTemplate) }
  }

  async create(user: any, input: { name?: unknown; body?: unknown }) {
    const name = cleanName(input?.name)
    const body = cleanBody(input?.body)
    const count = await this.templateModel.countDocuments({ user: user._id })
    if (count >= MAX_TEMPLATES) {
      fail(TEMPLATE_ERRORS.limitReached, HttpStatus.BAD_REQUEST)
    }
    if (await this.templateModel.exists({ user: user._id, name })) {
      fail(TEMPLATE_ERRORS.nameTaken, HttpStatus.CONFLICT)
    }
    try {
      const template = await this.templateModel.create({
        user: user._id,
        name,
        body,
        useCount: 0,
      })
      // Parallel creates can all pass the count above. The ones past the
      // limit, by insert order, are taken back.
      const before = await this.templateModel.countDocuments({
        user: user._id,
        _id: { $lte: template._id },
      })
      if (before > MAX_TEMPLATES) {
        await this.templateModel.deleteOne({ _id: template._id, user: user._id })
        fail(TEMPLATE_ERRORS.limitReached, HttpStatus.BAD_REQUEST)
      }
      return { data: presentTemplate(template) }
    } catch (e) {
      if (isDuplicateKey(e)) fail(TEMPLATE_ERRORS.nameTaken, HttpStatus.CONFLICT)
      throw e
    }
  }

  async update(
    user: any,
    id: string,
    input: { name?: unknown; body?: unknown },
  ) {
    const template = await this.findOwn(user, id)
    const set: Record<string, string> = {}
    if (input?.name !== undefined) set.name = cleanName(input.name)
    if (input?.body !== undefined) set.body = cleanBody(input.body)
    if (!Object.keys(set).length) {
      fail(TEMPLATE_ERRORS.noChange, HttpStatus.BAD_REQUEST)
    }
    if (
      set.name &&
      set.name !== template.name &&
      (await this.templateModel.exists({
        user: user._id,
        name: set.name,
        _id: { $ne: template._id },
      }))
    ) {
      fail(TEMPLATE_ERRORS.nameTaken, HttpStatus.CONFLICT)
    }
    try {
      const updated = await this.templateModel
        .findOneAndUpdate(
          { _id: template._id, user: user._id },
          { $set: set },
          { returnDocument: 'after' },
        )
        .lean()
      if (!updated) fail(TEMPLATE_ERRORS.notFound, HttpStatus.NOT_FOUND)
      return { data: presentTemplate(updated) }
    } catch (e) {
      if (isDuplicateKey(e)) fail(TEMPLATE_ERRORS.nameTaken, HttpStatus.CONFLICT)
      throw e
    }
  }

  async remove(user: any, id: string) {
    const template = await this.findOwn(user, id)
    await this.templateModel.deleteOne({ _id: template._id, user: user._id })
  }

  /**
   * The text of a send-sms body: its own message, or the template filled in
   * with its variables. Runs before any send check, so size and plan checks
   * see the final text.
   */
  async resolveSend<T extends Record<string, any>>(
    user: any,
    body: T,
  ): Promise<{ body: T; templateId?: Types.ObjectId }> {
    if (!given(body?.templateId)) return { body }
    if (given(body.message) || given(body.smsBody)) {
      fail(TEMPLATE_ERRORS.both, HttpStatus.BAD_REQUEST)
    }
    const template = await this.findOwn(user, body.templateId)
    const vars = variableValues(template.body, body.variables)
    assertRenderedLengthFits(template.body, vars)
    const message = renderTemplate(template.body, vars)
    return { body: { ...body, message }, templateId: template._id }
  }

  /** The messageTemplate of a bulk job body: its own, or the template's. */
  async resolveBulkJob<T extends Record<string, any>>(
    user: any,
    body: T,
  ): Promise<{ body: T; templateId?: Types.ObjectId }> {
    if (!given(body?.templateId)) return { body }
    if (given(body.messageTemplate)) {
      fail(TEMPLATE_ERRORS.both, HttpStatus.BAD_REQUEST)
    }
    const template = await this.findOwn(user, body.templateId)
    return {
      body: { ...body, messageTemplate: template.body },
      templateId: template._id,
    }
  }

  /** Counts one use. Never throws, so callers need not wait for it. */
  async markUsed(user: any, id: Types.ObjectId | undefined) {
    if (!id) return
    await this.templateModel
      .updateOne(
        { _id: id, user: user._id },
        { $set: { lastUsedAt: new Date() }, $inc: { useCount: 1 } },
      )
      .catch(() => undefined)
  }
}
