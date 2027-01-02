import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import { cellText } from '../bulk-jobs/bulk-job-rows'
import {
  MAX_TEMPLATE_VARIABLES,
  missingVariables,
  renderedLength,
  renderTemplate,
  requiredVariables,
  templateVariables,
  TemplateVars,
} from '../bulk-jobs/bulk-template'
import { MAX_MESSAGE_BYTES } from '../message-size'
import {
  MessageTemplate,
  TEMPLATE_NAME_COLLATION,
} from './message-template.schema'
import { escapeRegExp } from '../../common/escape-regexp'
import { BillingService } from '../../billing/billing.service'

// Safety cap for an account whose plan sets no limit (-1). A plan or
// override with a number uses that number exactly, above or below this.
export const MAX_TEMPLATES = 1000
export const MAX_NAME_LENGTH = 60
export const MAX_BODY_LENGTH = 1600
// List paging. The default page holds 100, the limit of the paid plans, so
// a client that ignores paging still gets all of those in one page.
export const DEFAULT_PAGE_SIZE = 100
export const MAX_PAGE_SIZE = 100

export const TEMPLATE_ERRORS = {
  notFound: 'Template not found',
  nameTaken: 'A template with this name already exists',
  both: 'Send either message or templateId, not both',
  name: `name must be 1 to ${MAX_NAME_LENGTH} characters`,
  body: `body must be 1 to ${MAX_BODY_LENGTH.toLocaleString('en-US')} characters`,
  variables: 'variables must be an object of text values',
  variableCount: `variables holds at most ${MAX_TEMPLATE_VARIABLES} values`,
  variableLength: `Each value in variables must be at most ${MAX_MESSAGE_BYTES} characters`,
  tooLong: `The message with these variables is longer than ${MAX_MESSAGE_BYTES} bytes`,
  noChange: 'Send name or body',
  strictVariables: 'strictVariables must be true or false',
  search: `search must be at most ${MAX_NAME_LENGTH} characters`,
} as const

/**
 * Paging from query text. Missing or invalid values fall back to page 1 and
 * the default size, as on the other list endpoints; limit is capped.
 */
export function templateListQuery(query: {
  page?: unknown
  limit?: unknown
  search?: unknown
}) {
  const page = parseInt(String(query?.page), 10)
  const limit = parseInt(String(query?.limit), 10)
  const search = typeof query?.search === 'string' ? query.search.trim() : ''
  if (search.length > MAX_NAME_LENGTH) {
    fail(TEMPLATE_ERRORS.search, HttpStatus.BAD_REQUEST)
  }
  return {
    page: Number.isInteger(page) && page > 0 ? page : 1,
    limit:
      Number.isInteger(limit) && limit > 0
        ? Math.min(limit, MAX_PAGE_SIZE)
        : DEFAULT_PAGE_SIZE,
    search,
  }
}

/** The 400 message for a strict send with variables that have no value. */
export function missingVariablesMessage(names: string[]) {
  const list = names.join(', ')
  return `strictVariables is on and these template variables have no value: ${list}`
}

function fail(message: string, status: HttpStatus): never {
  throw new HttpException({ message }, status)
}

/**
 * The 400 for a create over the limit, in the shape webhooks use. Upgrade
 * wording only when a bigger self-serve plan exists.
 */
export function limitReachedError(
  limit: number,
  count: number,
  planLimit: boolean,
  canUpgrade = false,
) {
  const templates = `template${limit === 1 ? '' : 's'}`
  const allows = `Your plan allows up to ${limit} ${templates} and you have ${count}.`
  // Over the limit after a plan change: the saved templates still work, and
  // a new one needs room, so name how many to delete.
  const makeRoom =
    count > limit
      ? `They all still work. To add a new one, delete ${count - limit + 1}`
      : 'Delete one'
  // With a limit of 0, deleting never makes room
  const noneAllowed = `${allows}${count ? ' They all still work.' : ''} To add one, ${canUpgrade ? 'upgrade your plan or ' : ''}contact support@textbee.dev for a higher limit.`
  const message = !planLimit
    ? `You have reached the maximum of ${limit.toLocaleString('en-US')} ${templates}. Delete a template or contact support@textbee.dev.`
    : limit === 0
      ? noneAllowed
      : canUpgrade
        ? `${allows} ${makeRoom}, upgrade your plan, or contact support@textbee.dev for a higher limit.`
        : `${allows} ${makeRoom} or contact support@textbee.dev for a higher limit.`
  return new HttpException(
    {
      message,
      hasReachedLimit: true,
      templateLimit: limit,
      templateCount: count,
    },
    HttpStatus.BAD_REQUEST,
  )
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
  // No prototype, so a variable named __proto__ keeps its value
  const vars: TemplateVars = Object.create(null)
  for (const name of templateVariables(body)) {
    if (Object.hasOwn(input, name)) vars[name] = cellText(input[name]) ?? ''
  }
  return vars
}

@Injectable()
export class MessageTemplatesService {
  constructor(
    @InjectModel(MessageTemplate.name)
    private templateModel: Model<MessageTemplate>,
    private readonly billingService: BillingService,
  ) {}

  // Subscription override, then plan, then unlimited (capped at
  // MAX_TEMPLATES). If the lookup fails, ask the caller to retry instead of
  // applying a limit that may be lower than the user's plan.
  private async templateLimit(user: any) {
    let limit: number
    try {
      const limits = await this.billingService.getUserLimits(String(user._id))
      limit = limits?.templateLimit ?? -1
    } catch (error) {
      console.error('templateLimit: failed to load limits', error)
      throw new HttpException(
        'Could not check your template limit. Please try again.',
        HttpStatus.SERVICE_UNAVAILABLE,
      )
    }
    return limit === -1
      ? { cap: MAX_TEMPLATES, planLimit: false }
      : { cap: limit, planLimit: true }
  }

  // Upgrade wording only when a bigger self-serve plan exists. If that
  // lookup fails, the error points to support instead of a wrong upgrade.
  private async limitError(
    user: any,
    cap: number,
    count: number,
    planLimit: boolean,
  ) {
    const canUpgrade =
      planLimit &&
      (await this.billingService
        .templateUpgradeAvailable(String(user._id), cap)
        .catch(() => false))
    return limitReachedError(cap, count, planLimit, canUpgrade)
  }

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

  async list(user: any, query: ReturnType<typeof templateListQuery>) {
    const { page, limit, search } = query
    const filter: Record<string, unknown> = { user: user._id }
    if (search) filter.name = { $regex: escapeRegExp(search), $options: 'i' }
    const [total, templates] = await Promise.all([
      this.templateModel.countDocuments(filter),
      // Descending puts templates never used (no lastUsedAt) last
      this.templateModel
        .find(filter, null, {
          // _id breaks ties: names equal without case, such as Abc and abc
          sort: { lastUsedAt: -1, name: 1, _id: 1 },
          skip: (page - 1) * limit,
          limit,
          collation: TEMPLATE_NAME_COLLATION,
        })
        .lean(),
    ])
    return {
      data: (templates as any[]).map(presentTemplate),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
    }
  }

  async create(user: any, input: { name?: unknown; body?: unknown }) {
    const name = cleanName(input?.name)
    const body = cleanBody(input?.body)
    const { cap, planLimit } = await this.templateLimit(user)
    const count = await this.templateModel.countDocuments({ user: user._id })
    if (count >= cap) throw await this.limitError(user, cap, count, planLimit)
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
      // Parallel creates can all pass the count above. A create that finds
      // the account past the limit after its insert is taken back, so a
      // race can fail both creates but never keeps one over the limit.
      const after = await this.templateModel.countDocuments({ user: user._id })
      if (after > cap) {
        await this.templateModel.deleteOne({
          _id: template._id,
          user: user._id,
        })
        const count = await this.templateModel.countDocuments({
          user: user._id,
        })
        throw await this.limitError(user, cap, count, planLimit)
      }
      return { data: presentTemplate(template) }
    } catch (e) {
      if (isDuplicateKey(e))
        fail(TEMPLATE_ERRORS.nameTaken, HttpStatus.CONFLICT)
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
      if (isDuplicateKey(e))
        fail(TEMPLATE_ERRORS.nameTaken, HttpStatus.CONFLICT)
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
    const strict = body.strictVariables
    if (strict != null && typeof strict !== 'boolean') {
      fail(TEMPLATE_ERRORS.strictVariables, HttpStatus.BAD_REQUEST)
    }
    const template = await this.findOwn(user, body.templateId)
    const vars = variableValues(template.body, body.variables)
    if (strict) {
      const missing = missingVariables(requiredVariables(template.body), vars)
      if (missing.length > 0) {
        fail(missingVariablesMessage(missing), HttpStatus.BAD_REQUEST)
      }
    }
    // A character is at least one byte: a longer text can never fit, so
    // it is refused before it is built
    if (renderedLength(template.body, vars) > MAX_MESSAGE_BYTES) {
      fail(TEMPLATE_ERRORS.tooLong, HttpStatus.BAD_REQUEST)
    }
    const message = renderTemplate(template.body, vars, MAX_MESSAGE_BYTES)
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
