import { MailSender } from './mail-sender'
import { MailService } from './mail.service'

// A JSON transport returns the built message instead of sending it.
jest.mock('./mail.config', () => ({
  mailTransportConfig: { jsonTransport: true },
}))

const layout = {
  brandName: 'textbee.dev',
  year: 2026,
  dashboardUrl: 'https://app.textbee.dev/dashboard',
}

const deletionContext = {
  ...layout,
  name: 'Alex',
  email: 'alex@example.com',
  message: 'Moving to a different provider.',
}

const sentMessage = (info: any) => JSON.parse(info.message)

describe('MailSender', () => {
  const env = process.env.MAIL_FROM
  beforeEach(() => {
    process.env.MAIL_FROM = 'textbee <noreply@example.com>'
  })
  afterEach(() => {
    if (env === undefined) delete process.env.MAIL_FROM
    else process.env.MAIL_FROM = env
    jest.restoreAllMocks()
  })

  it('renders a file template inside the shared layout and partials', async () => {
    const sender = new MailSender()

    const info = await sender.sendMail({
      to: 'alex@example.com',
      subject: 'Deletion',
      template: 'account-deletion-request',
      context: deletionContext,
    })

    const { html } = sentMessage(info)
    // Layout partial
    expect(html).toMatch(/^<!DOCTYPE html>/)
    expect(html).toContain(
      '<title>Your account is scheduled for deletion - textbee.dev</title>',
    )
    // Template body and the email-note partial
    expect(html).toContain('Hi Alex,')
    expect(html).toContain('textbee account for alex@example.com')
    expect(html).toContain('Reason you gave: Moving to a different provider.')
    expect(html).toContain('background:#f7f9fc; border:1px solid #e9edf3')
    expect(html).not.toContain('{{')
  })

  it('escapes context values', async () => {
    const sender = new MailSender()

    const info = await sender.sendMail({
      to: 'alex@example.com',
      subject: 'Deletion',
      template: 'account-deletion-request',
      context: { ...deletionContext, name: '<script>x</script>' },
    })

    expect(sentMessage(info).html).toContain(
      'Hi &lt;script&gt;x&lt;/script&gt;,',
    )
  })

  it('refuses to send when a template variable is missing (strict mode)', async () => {
    const sender = new MailSender()
    const transport = jest.spyOn((sender as any).transporter, 'sendMail')
    const withoutName: Record<string, unknown> = { ...deletionContext }
    delete withoutName.name

    await expect(
      sender.sendMail({
        to: 'alex@example.com',
        subject: 'Deletion',
        template: 'account-deletion-request',
        context: withoutName,
      }),
    ).rejects.toThrow(/"name" not defined/)
    expect(transport).not.toHaveBeenCalled()
  })

  it('rejects an unknown template', async () => {
    const sender = new MailSender()

    await expect(
      sender.sendMail({ to: 'a@example.com', template: 'no-such-template' }),
    ).rejects.toThrow(/ENOENT/)
  })

  it('sends raw html as is and ignores the template', async () => {
    const sender = new MailSender()
    const transport = jest.spyOn((sender as any).transporter, 'sendMail')
    const html = "<p style='color:red'>Hello &bull; there</p>"

    const info = await sender.sendMail({
      to: 'alex@example.com',
      subject: 'Raw',
      html,
      template: 'account-deletion-request',
      context: {},
    })

    expect(sentMessage(info).html).toBe(html)
    const passed = transport.mock.calls[0][0] as Record<string, unknown>
    expect(passed).not.toHaveProperty('template')
    expect(passed).not.toHaveProperty('context')
  })

  it('defaults the sender to MAIL_FROM and keeps an explicit one', async () => {
    const sender = new MailSender()

    const fallback = await sender.sendMail({
      to: 'a@example.com',
      html: '<p>x</p>',
    })
    const explicit = await sender.sendMail({
      to: 'a@example.com',
      from: 'support@example.com',
      html: '<p>x</p>',
    })

    expect(sentMessage(fallback).from).toEqual({
      address: 'noreply@example.com',
      name: 'textbee',
    })
    expect(sentMessage(explicit).from).toEqual({
      address: 'support@example.com',
      name: '',
    })
  })

  it('returns the transport result as MailService info', async () => {
    const sender = new MailSender()
    const sentEmailModel: any = { create: jest.fn().mockResolvedValue({}) }
    jest
      .spyOn((sender as any).transporter, 'sendMail')
      .mockResolvedValue({ response: '250 Ok abc-1' } as never)
    const service = new MailService(
      sender,
      sentEmailModel,
      undefined as any,
      undefined as any,
      undefined as any,
    )

    await service.sendEmail({
      to: 'alex@example.com',
      subject: 'Hi',
      html: '<p>Hi</p>',
      from: undefined,
    })

    expect(sentEmailModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'sent',
        providerMessageId: 'abc-1',
        providerResponse: '250 Ok abc-1',
      }),
    )
  })

  it('records a transport error as a failed send, as before', async () => {
    const sender = new MailSender()
    const sentEmailModel: any = { create: jest.fn().mockResolvedValue({}) }
    jest
      .spyOn((sender as any).transporter, 'sendMail')
      .mockRejectedValue(new Error('smtp down'))
    const service = new MailService(
      sender,
      sentEmailModel,
      undefined as any,
      undefined as any,
      undefined as any,
    )
    jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined)

    await expect(
      service.sendEmailFromTemplate({
        to: 'alex@example.com',
        subject: 'Deletion',
        template: 'account-deletion-request',
        context: deletionContext,
      }),
    ).resolves.toBeUndefined()

    expect(sentEmailModel.create).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error: 'smtp down',
        type: 'account-deletion-request',
      }),
    )
  })
})
