import { Injectable } from '@nestjs/common'
import * as fs from 'fs'
import * as path from 'path'
import * as handlebars from 'handlebars'
import inlineCss from 'inline-css'
import {
  createTransport,
  SendMailOptions as TransportMailOptions,
  SentMessageInfo,
  Transporter,
} from 'nodemailer'
import { mailTransportConfig } from './mail.config'
import { TEMPLATE_DIR } from './render-template'

const PARTIAL_DIR = path.join(TEMPLATE_DIR, 'partials')
const COMPILE_OPTIONS = { strict: true }

type Address = string | { name: string; address: string }

// Same address shapes the previous mailer accepted.
export interface SendMailOptions extends Omit<
  TransportMailOptions,
  'to' | 'cc' | 'from' | 'replyTo'
> {
  to?: Address | Address[]
  cc?: Address | Address[]
  from?: Address
  replyTo?: Address
  /** File name in the templates folder, without .hbs. Ignored when html is set. */
  template?: string
  context?: Record<string, any>
}

/**
 * Sends mail through nodemailer. A template send renders the .hbs file with
 * the shared partials in strict mode, then inlines its CSS.
 */
@Injectable()
export class MailSender {
  private readonly transporter: Transporter = createTransport(
    mailTransportConfig,
    { from: `${process.env.MAIL_FROM}` },
  )
  private readonly hbs = handlebars.create()
  private readonly templates = new Map<string, handlebars.TemplateDelegate>()
  private partials?: Record<string, handlebars.TemplateDelegate>

  constructor() {
    this.hbs.registerHelper('concat', (...args: any[]) => {
      args.pop()
      return args.join('')
    })
  }

  async sendMail(options: SendMailOptions): Promise<SentMessageInfo> {
    const { template, context, ...mail } = options
    if (template && !mail.html) {
      mail.html = await this.render(template, context)
    }
    return this.transporter.sendMail(mail)
  }

  async render(name: string, context?: Record<string, any>): Promise<string> {
    const html = this.compile(name)(context, { partials: this.getPartials() })
    return inlineCss(html, { url: ' ' })
  }

  private compile(name: string, dir = TEMPLATE_DIR) {
    let compiled = this.templates.get(name)
    if (!compiled) {
      const source = fs.readFileSync(path.join(dir, `${name}.hbs`), 'utf8')
      compiled = this.hbs.compile(source, COMPILE_OPTIONS)
      this.templates.set(name, compiled)
    }
    return compiled
  }

  private getPartials() {
    if (!this.partials) {
      const partials: Record<string, handlebars.TemplateDelegate> = {}
      for (const file of fs.readdirSync(PARTIAL_DIR)) {
        if (!file.endsWith('.hbs')) continue
        const name = path.basename(file, '.hbs')
        partials[name] = this.compile(name, PARTIAL_DIR)
      }
      this.partials = partials
    }
    return this.partials
  }
}
