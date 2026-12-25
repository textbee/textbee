import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { ApiEndpoints } from '@/config/api'
import { API_BASE_URL, mockDevices } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { TestProviders } from '@/test/render'
import SendSms from '../send-sms'
import SmsComposerDialog from '../message-history/sms-composer-dialog'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const serve = (deliveryMode?: string, over: object = {}) =>
  server.use(
    http.get(`${API_BASE_URL}${ApiEndpoints.gateway.listDevices()}`, () =>
      HttpResponse.json({
        data: [
          {
            ...mockDevices[0],
            enabled: true,
            isDefault: true,
            appVersionCode: 27,
            deliveryMode,
            ...over,
          },
        ],
      })
    )
  )
const hint = /can take a few minutes to send|cannot get messages to send/

const composer = (
  <SmsComposerDialog
    open
    onOpenChange={() => {}}
    title='Reply'
    description='Send a reply'
    icon={() => null}
    deviceId={mockDevices[0]._id}
    submitLabel='Send'
    successTitle='Sent'
    errorTitle='Not sent'
  />
)

describe.each([
  ['the send form', <SendSms key='form' />],
  ['the message dialog', composer],
])('the push hint on %s', (_name, screenUnderTest) => {
  it('shows for a chosen device without push', async () => {
    serve('poll')
    render(screenUnderTest, { wrapper: TestProviders })
    expect(await screen.findByText(hint)).not.toHaveClass('text-warning')
    // Read out with the field it is about
    expect(screen.getByRole('combobox', { name: 'Send from' })).toHaveAccessibleDescription(hint)
  })

  it('warns when no message can reach the device', async () => {
    serve('none')
    render(screenUnderTest, { wrapper: TestProviders })
    expect(await screen.findByText(/cannot get messages to send/)).toHaveClass('text-warning')
  })

  it('also warns when that device is offline', async () => {
    serve('none', { lastHeartbeat: new Date(Date.now() - 5 * 3600 * 1000).toISOString() })
    render(screenUnderTest, { wrapper: TestProviders })
    expect(await screen.findByText(/cannot get messages to send/)).toHaveClass('text-warning')
  })

  it.each([
    ['push', {}],
    [undefined, {}],
    ['poll', { apiKeyRevoked: true }],
    ['poll', { lastHeartbeat: new Date(Date.now() - 5 * 3600 * 1000).toISOString() }],
  ])('does not show for %s with %o', async (mode, over) => {
    serve(mode, over)
    render(screenUnderTest, { wrapper: TestProviders })
    // The chosen device's name: the list has loaded
    await screen.findAllByText(new RegExp(String(mockDevices[0].model)))
    expect(screen.queryByText(hint)).toBeNull()
  })
})
