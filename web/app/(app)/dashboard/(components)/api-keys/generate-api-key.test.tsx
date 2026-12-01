import { describe, expect, it } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { API_BASE_URL } from '@/test/fixtures'
import { renderWithProviders, screen, userEvent, within } from '@/test/render'
import GenerateApiKey from './generate-api-key'

const SIGN_IN_TEXT = /a device connects without a key: tap Sign in with textbee/
const KEY_ONLY_TEXT = /Open the textbee app and scan the QR code/

function signIn(enabled: boolean) {
  server.use(
    http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
      HttpResponse.json({ data: { enabled } })
    ),
    http.post(`${API_BASE_URL}/auth/api-keys`, () =>
      HttpResponse.json({ data: 'tb_new' })
    )
  )
}

async function generate() {
  renderWithProviders(<GenerateApiKey />)
  await userEvent.click(screen.getByRole('button', { name: /Generate API Key/i }))
  const confirm = await screen.findByRole('dialog', { name: /Create new API Key/i })
  await userEvent.click(
    within(confirm).getByRole('button', { name: /Generate API Key/i })
  )
  return screen.findByRole('dialog', { name: /Your API Key/i })
}

describe('generated API key dialog', () => {
  it('leads with Sign in with textbee while phone sign-in is on', async () => {
    signIn(true)
    const dialog = await generate()
    expect(await within(dialog).findByText(SIGN_IN_TEXT)).toBeInTheDocument()
    expect(within(dialog).queryByText(KEY_ONLY_TEXT)).not.toBeInTheDocument()
  })

  it('keeps the QR code steps while phone sign-in is off', async () => {
    signIn(false)
    const dialog = await generate()
    expect(within(dialog).getByText(KEY_ONLY_TEXT)).toBeInTheDocument()
    expect(within(dialog).queryByText(SIGN_IN_TEXT)).not.toBeInTheDocument()
  })
})
