import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import { CreateWebhookDialog } from './create-webhook-dialog'
import { EditWebhookDialog } from './edit-webhook-dialog'

const create = vi.fn()
const update = vi.fn()

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  useDevices: () => ({ data: [], isSuccess: true }),
  useCreateWebhook: () => ({ mutate: create, isPending: false }),
  useUpdateWebhook: () => ({ mutate: update, isPending: false }),
}))

const TEST_URL = 'https://n8n.example.com/webhook-test/abc'
const OWN_URL = 'https://api.textbee.dev/api/v1/webhooks'
const OWN_TEXT = /this is textbee's own address/i

// Radix checks pointer-events before dispatching, which jsdom does not compute.
const user = userEvent.setup({ pointerEventsCheck: 0 })

const urlInput = () => screen.getByLabelText('Delivery URL')
const renderCreate = () =>
  renderWithProviders(<CreateWebhookDialog open onOpenChange={() => {}} />)
const editDialog = (deliveryUrl: string, open = true) => (
  <EditWebhookDialog
    open={open}
    onOpenChange={() => {}}
    webhook={{
      _id: 'w1',
      deliveryUrl,
      events: ['MESSAGE_RECEIVED'],
      isActive: true,
      signingSecret: 'a'.repeat(24),
    }}
  />
)
const renderEdit = (deliveryUrl: string) =>
  renderWithProviders(editDialog(deliveryUrl))

beforeEach(() => vi.clearAllMocks())

describe('Delivery URL of the webhook forms', () => {
  it('shows no hint for a normal address', async () => {
    renderCreate()
    await user.type(urlInput(), 'https://example.com/hook')

    expect(screen.getByRole('status')).toBeEmptyDOMElement()
  })

  it('offers the production address for an n8n test address', async () => {
    renderCreate()
    await user.type(urlInput(), TEST_URL)
    expect(screen.getByRole('status')).toHaveTextContent('n8n test address')

    await user.click(
      screen.getByRole('button', { name: 'Use production address' })
    )

    expect(urlInput()).toHaveValue('https://n8n.example.com/webhook/abc')
    expect(screen.getByRole('status')).toHaveTextContent(
      'Publish (activate) the workflow in n8n'
    )
    expect(urlInput()).toHaveFocus()
  })

  it('still saves an n8n test address', async () => {
    renderCreate()
    await user.type(urlInput(), TEST_URL)
    await user.click(screen.getByRole('button', { name: /^create/i }))

    await waitFor(() =>
      expect(create.mock.calls[0]?.[0].deliveryUrl).toBe(TEST_URL)
    )
  })

  it('does not create a webhook with the address of textbee', async () => {
    renderCreate()
    await user.type(urlInput(), OWN_URL)
    await user.click(screen.getByRole('button', { name: /^create/i }))

    await waitFor(() => expect(urlInput()).toBeInvalid())
    expect(screen.getAllByText(OWN_TEXT)).toHaveLength(1)
    expect(create).not.toHaveBeenCalled()
  })

  it('warns about a saved own address and still saves other edits', async () => {
    renderEdit(OWN_URL)
    expect(screen.getByRole('status')).toHaveTextContent(OWN_TEXT)

    await user.type(screen.getByLabelText('Name (optional)'), 'Orders')
    await user.click(screen.getByRole('button', { name: /save|update/i }))

    await waitFor(() =>
      expect(update.mock.calls[0]?.[0]).toMatchObject({
        name: 'Orders',
        deliveryUrl: OWN_URL,
      })
    )
  })

  it('shows the saved address again after a cancelled change', async () => {
    const { rerender } = renderEdit(TEST_URL)
    await user.click(
      screen.getByRole('button', { name: 'Use production address' })
    )
    expect(urlInput()).toHaveValue('https://n8n.example.com/webhook/abc')

    rerender(editDialog(TEST_URL, false))
    rerender(editDialog(TEST_URL, true))

    expect(urlInput()).toHaveValue(TEST_URL)
    expect(screen.getByRole('status')).toHaveTextContent('n8n test address')
  })

  it('keeps a saved change when the dialog reopens before the list reloads', async () => {
    update.mockImplementation((_payload, { onSuccess }) => onSuccess())
    const { rerender } = renderEdit(TEST_URL)
    await user.click(
      screen.getByRole('button', { name: 'Use production address' })
    )
    await user.click(screen.getByRole('button', { name: /save|update/i }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))

    rerender(editDialog(TEST_URL, false))
    rerender(editDialog(TEST_URL, true))

    expect(urlInput()).toHaveValue('https://n8n.example.com/webhook/abc')
  })

  it('does not change a webhook to the address of textbee', async () => {
    renderEdit('https://example.com/hook')
    await user.clear(urlInput())
    await user.type(urlInput(), OWN_URL)
    await user.click(screen.getByRole('button', { name: /save|update/i }))

    await waitFor(() => expect(urlInput()).toBeInvalid())
    expect(update).not.toHaveBeenCalled()
  })
})
