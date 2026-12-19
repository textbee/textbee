import { MailSender } from './mail-sender'
import { layoutContext, renderTemplate } from './render-template'

describe('email layout links', () => {
  const env = { ...process.env }
  afterEach(() => {
    process.env = { ...env }
  })

  it('links the footer Dashboard to the configured app', () => {
    process.env.APP_PUBLIC_URL = 'https://sms.example.test'
    const html = renderTemplate('account-deletion-request', {})
    expect(html).toContain("href='https://sms.example.test/dashboard'")
    expect(html).not.toContain('https://app.textbee.dev/dashboard')
  })
})

describe('webhook paused email', () => {
  const render = (context: Record<string, unknown>) =>
    renderTemplate('webhook-subscription-disabled', {
      name: 'Sam',
      deliveryHost: 'hooks.example.com',
      ...context,
    }).replace(/\s+/g, ' ')

  it('shows the host and the general advice', () => {
    const html = render({})
    expect(html).toContain('hooks.example.com')
    expect(html).toContain('Fix the endpoint, then switch the webhook back on')
  })

  it('explains an n8n test address', () => {
    const html = render({ isN8nTest: true })
    expect(html).toContain('looks like an n8n test address')
    expect(html).not.toContain('Fix the endpoint')
  })

  it('sends the owner of a Zapier webhook to Zapier', () => {
    const html = render({ isZapier: true, preheader: 'Check the Zap.' })
    expect(html).toContain(
      'In Zapier, check that the Zap is on. If it is on already, turn it off and on again.',
    )
    expect(html).toContain('Check the Zap.')
    expect(html).not.toContain('Fix the endpoint')
    expect(html).not.toContain('switch the webhook back on in the dashboard.')
  })

  it("explains textbee's own address", () => {
    const html = render({ isOwnApi: true })
    expect(html).toContain("is textbee's own address")
    expect(html).not.toContain('Fix the endpoint')
  })
})

describe('webhook auto-disable admin summary', () => {
  it('lists the host of each webhook', async () => {
    const html = await new MailSender().render(
      'webhook-auto-disable-admin-summary',
      {
        ...layoutContext(),
        title: 'Webhook auto-disable summary',
        runAt: '2026-12-17T04:00:00.000Z',
        count: 1,
        rows: [
          {
            id: 'ws_1',
            deliveryHost: 'hooks.example.com',
            failed: 88,
            total: 90,
            failureRate: 98,
          },
        ],
      },
    )
    expect(html).toContain('hooks.example.com')
  })
})
