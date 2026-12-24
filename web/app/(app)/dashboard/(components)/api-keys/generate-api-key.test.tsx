import { describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { API_BASE_URL } from '@/test/fixtures'
import {
  fireEvent,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
  within,
} from '@/test/render'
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

async function generate(purpose?: 'code' | 'device') {
  renderWithProviders(<GenerateApiKey purpose={purpose} />)
  await userEvent.click(screen.getByRole('button', { name: /Generate API Key/i }))
  const confirm = await screen.findByRole('dialog', { name: /Create new API Key/i })
  await userEvent.click(
    within(confirm).getByRole('button', { name: /Generate API Key/i })
  )
  return screen.findByRole('dialog', { name: /Your API Key/i })
}

describe('API key dialog for code', () => {
  it('leads with a first request and keeps the QR code behind a link', async () => {
    signIn(true)
    const dialog = await generate()
    expect(within(dialog).getByText('Send your first SMS')).toBeInTheDocument()
    expect(dialog.textContent).toContain('x-api-key: tb_new')
    expect(
      await within(dialog).findByText(/It needs no key: tap Sign in with textbee/)
    ).toBeInTheDocument()
    expect(within(dialog).queryByRole('img', { name: /QR code/ })).not.toBeInTheDocument()

    const toggle = within(dialog).getByRole('button', { name: 'Older app? Show QR code' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(toggle)
    expect(within(dialog).getByRole('img', { name: /QR code/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Hide QR code' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )
  })

  it('switches the example language', async () => {
    signIn(true)
    const dialog = await generate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Python' }))
    expect(within(dialog).getByRole('button', { name: 'Python' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(dialog.textContent).toContain("api_key='tb_new'")
    expect(dialog.textContent).toContain('pip install textbee')
  })

  it('copies the key', async () => {
    signIn(true)
    const writeText = vi.fn().mockResolvedValue(undefined)
    const dialog = await generate()
    Object.assign(navigator, { clipboard: { writeText } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy API key' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('tb_new'))
  })

  it('starts fresh each time the dialog opens', async () => {
    signIn(true)
    let dialog = await generate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Python' }))
    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Older app? Show QR code' })
    )
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await userEvent.click(screen.getByRole('button', { name: /Generate API Key/i }))
    const confirm = await screen.findByRole('dialog', { name: /Create new API Key/i })
    await userEvent.click(within(confirm).getByRole('button', { name: /Generate API Key/i }))
    dialog = await screen.findByRole('dialog', { name: /Your API Key/i })
    expect(within(dialog).getByRole('button', { name: 'cURL' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    expect(within(dialog).queryByRole('img', { name: /QR code/ })).not.toBeInTheDocument()
  })

  it('offers the QR code for every app while phone sign-in is off', async () => {
    signIn(false)
    const dialog = await generate()
    expect(
      await within(dialog).findByText(/Scan the QR code in the textbee app/)
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(/It needs no key/)).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Show QR code' }))
    expect(within(dialog).getByRole('img', { name: /QR code/ })).toBeInTheDocument()
  })
})

describe('API key dialog for a device', () => {
  it('leads with Sign in with textbee while phone sign-in is on', async () => {
    signIn(true)
    const dialog = await generate('device')
    expect(await within(dialog).findByText(SIGN_IN_TEXT)).toBeInTheDocument()
    expect(within(dialog).queryByText(KEY_ONLY_TEXT)).not.toBeInTheDocument()
    expect(within(dialog).queryByText('Send your first SMS')).not.toBeInTheDocument()
  })

  it('leads with Sign in with textbee when the settings request fails', async () => {
    signIn(true)
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
        HttpResponse.json({ error: 'down' }, { status: 500 })
      )
    )
    const dialog = await generate('device')
    expect(within(dialog).getByText(SIGN_IN_TEXT)).toBeInTheDocument()
  })

  it('keeps the QR code steps while phone sign-in is off', async () => {
    signIn(false)
    const dialog = await generate('device')
    expect(within(dialog).getByText(KEY_ONLY_TEXT)).toBeInTheDocument()
    expect(within(dialog).queryByText(SIGN_IN_TEXT)).not.toBeInTheDocument()
  })
})
