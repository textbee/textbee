import { readFileSync } from 'fs'
import { join } from 'path'
import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { appHost } from './email-links'
import {
  MissingVariableError,
  placeholders,
  RenderedDocument,
  renderDocument,
  TemplateVars,
} from './email-render'
import {
  EmailTemplate,
  EmailTemplateDocument,
} from './schemas/email-template.schema'

export interface DefaultEmailTemplate {
  key: string
  stream: string
  name: string
  enabled: boolean
  sender: string
  footer: string
  shell: boolean
  listUnsubscribeHeader: boolean
  subject: string
  preheader: string
  body: string
  variables: Record<string, string>
}

export interface DefaultEmailFooter {
  key: string
  body: string
}

interface EmailDefaults {
  senders: Record<string, { from: string; replyTo: string }>
  footers: DefaultEmailFooter[]
  templates: DefaultEmailTemplate[]
}

export interface ResolvedEmail {
  template: DefaultEmailTemplate
  enabled: boolean
  // Override version whose copy was used, or 0 for the base or bundled copy.
  version: number
  document?: RenderedDocument
}

type Override = Pick<
  EmailTemplate,
  | 'key'
  | 'subject'
  | 'preheader'
  | 'body'
  | 'baseSubject'
  | 'basePreheader'
  | 'baseBody'
  | 'enabled'
  | 'version'
>

interface Copy {
  subject: string
  preheader: string
  body: string
}

export const CACHE_TTL_MS = 60 * 1000
const COPY_FIELDS = ['subject', 'preheader', 'body'] as const
// Verification and password emails always send; an account cannot work without them.
// The device and app connected notices always send too: they are how an owner
// sees a device or an AI app they did not add, and the webhook notices are how
// they see where a connected app sends their SMS.
export const ALWAYS_ENABLED = new Set(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'])
const USAGE_BAR_VARS = ['usageLabel', 'used', 'limit']

export const EMAIL_DEFAULTS: EmailDefaults = JSON.parse(
  readFileSync(join(__dirname, 'email-templates', 'defaults.json'), 'utf8'),
)

const hasCopy = (row?: Override) =>
  !!row && COPY_FIELDS.some((f) => typeof row[f] === 'string')

const hasBaseCopy = (row?: Override) =>
  !!row &&
  [row.baseSubject, row.basePreheader, row.baseBody].every((f) => typeof f === 'string')

/** Placeholders an edited template may use. */
export const allowedPlaceholders = (
  template: DefaultEmailTemplate,
  text: string,
): Set<string> => {
  const allowed = new Set([
    ...Object.keys(template.variables ?? {}),
    'year',
    'unsubscribeUrl',
    'appHost',
  ])
  if (text.includes('{{usageBar}}')) USAGE_BAR_VARS.forEach((v) => allowed.add(v))
  return allowed
}

const outside = (text: string, allowed: Set<string>) =>
  placeholders(text).filter((p) => !allowed.has(p))

@Injectable()
export class EmailTemplatesService {
  private readonly logger = new Logger(EmailTemplatesService.name)
  private cache?: { at: number; rows: Map<string, Override> }
  private readonly baseMissingLogged = new Set<string>()

  constructor(
    @InjectModel(EmailTemplate.name)
    private readonly emailTemplateModel: Model<EmailTemplateDocument>,
  ) {}

  getDefault(key: string): DefaultEmailTemplate | undefined {
    return EMAIL_DEFAULTS.templates.find((t) => t.key === key)
  }

  sender(key: string): { from: string; replyTo: string } | undefined {
    return EMAIL_DEFAULTS.senders[key]
  }

  private async overrides(): Promise<Map<string, Override>> {
    if (this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) {
      return this.cache.rows
    }
    try {
      const rows = (await this.emailTemplateModel
        .find(
          {},
          {
            key: 1,
            subject: 1,
            preheader: 1,
            body: 1,
            baseSubject: 1,
            basePreheader: 1,
            baseBody: 1,
            enabled: 1,
            version: 1,
          },
        )
        .lean()) as Override[]
      this.cache = { at: Date.now(), rows: new Map(rows.map((r) => [r.key, r])) }
    } catch (e) {
      this.logger.error(`Failed to load email template overrides: ${e?.message}`)
      // Keep serving the last good copy, or the defaults, until the next try.
      this.cache = { at: Date.now(), rows: this.cache?.rows ?? new Map() }
    }
    return this.cache.rows
  }

  private overrideFailed(key: string, reason: string) {
    this.logger.warn(`email_template_override_failed key=${key} reason=${reason}`)
  }

  /**
   * Effective copy rendered with the given variables: the admin edit, else the
   * base copy, else the bundled copy. A copy that does not render is skipped.
   */
  async render(key: string, vars: TemplateVars): Promise<ResolvedEmail> {
    const template = this.getDefault(key)
    if (!template) throw new Error(`Unknown email template: ${key}`)

    const allVars: TemplateVars = { ...vars, appHost: appHost() }

    const rows = await this.overrides()
    const row = rows.get(key)
    let enabled = typeof row?.enabled === 'boolean' ? row.enabled : template.enabled
    if (!enabled && ALWAYS_ENABLED.has(key)) {
      this.logger.warn(`email_template_disable_ignored key=${key}`)
      enabled = true
    }
    if (!enabled) return { template, enabled, version: 0 }

    const footerKey = `footer_${template.footer}`
    const defaultFooter = EMAIL_DEFAULTS.footers.find((f) => f.key === footerKey)
    if (!defaultFooter) throw new Error(`Unknown email footer: ${footerKey}`)

    const bundled: Copy = {
      subject: template.subject,
      preheader: template.preheader,
      body: template.body,
    }
    const candidates: Array<{ copy: Copy; version: number; label: string }> = []
    if (hasCopy(row)) {
      const base = hasBaseCopy(row) ? baseCopy(row) : bundled
      candidates.push({
        copy: {
          subject: row.subject ?? base.subject,
          preheader: row.preheader ?? base.preheader,
          body: row.body ?? base.body,
        },
        version: row.version ?? 0,
        label: 'edit',
      })
    }
    if (hasBaseCopy(row)) {
      candidates.push({ copy: baseCopy(row), version: 0, label: 'base' })
    } else if (!this.baseMissingLogged.has(key)) {
      this.baseMissingLogged.add(key)
      this.logger.warn(`email_template_base_missing key=${key}`)
    }
    candidates.push({ copy: bundled, version: 0, label: 'bundled' })

    const footerRow = rows.get(footerKey)
    const footer =
      [footerRow?.body, footerRow?.baseBody].find(
        (body): body is string =>
          typeof body === 'string' && this.validFooter(footerKey, body),
      ) ?? defaultFooter.body

    for (const { copy, version, label } of candidates) {
      const text = `${copy.subject}\n${copy.preheader}\n${copy.body}`
      const bad = outside(text, allowedPlaceholders(template, copy.body))
      if (bad.length) {
        this.overrideFailed(key, `${label} placeholder ${bad.join(',')}`)
        continue
      }
      try {
        const document = renderDocument({ ...copy, shell: template.shell }, footer, allVars)
        return { template, enabled, version, document }
      } catch (e) {
        if (!(e instanceof MissingVariableError)) throw e
        this.overrideFailed(key, `${label} missing ${e.variable}`)
      }
    }
    return {
      template,
      enabled,
      version: 0,
      document: renderDocument(
        { ...bundled, shell: template.shell },
        defaultFooter.body,
        allVars,
      ),
    }
  }

  private validFooter(footerKey: string, body: string): boolean {
    const bad = outside(body, new Set(['year', 'unsubscribeUrl']))
    if (bad.length) this.overrideFailed(footerKey, `placeholder ${bad.join(',')}`)
    return !bad.length
  }
}

function baseCopy(row: Override): Copy {
  return {
    subject: row.baseSubject ?? '',
    preheader: row.basePreheader ?? '',
    body: row.baseBody ?? '',
  }
}
