import { renderTemplate } from './render-template'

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
