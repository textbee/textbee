import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forwardRef } from 'react'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ApiKeys from './api-keys'
import type { ApiKey, WebhookSubscription } from '@/lib/api/types'
import { shortDate } from '@/lib/device-link'

const HOUR_MS = 60 * 60 * 1000
const ago = (hours: number) => new Date(Date.now() - hours * HOUR_MS).toISOString()

let apiKeys: ApiKey[] = []
let webhooks: WebhookSubscription[] | undefined = []
const { refetch, revokeApiKey, toast } = vi.hoisted(() => ({
  refetch: vi.fn(),
  revokeApiKey: vi.fn(),
  toast: vi.fn(),
}))

vi.mock('@/lib/api', () => ({
  useApiKeys: () => ({ isPending: false, error: null, data: apiKeys, refetch }),
  useRevokeApiKey: () => ({ mutate: revokeApiKey, isPending: false }),
  useDeleteApiKey: () => ({ mutate: vi.fn(), isPending: false }),
  useRenameApiKey: () => ({ mutate: vi.fn(), isPending: false }),
  useWebhooks: () => ({ data: webhooks }),
}))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))
vi.mock('./generate-api-key', () => {
  const GenerateApiKey = forwardRef(() => null)
  GenerateApiKey.displayName = 'GenerateApiKey'
  return { default: GenerateApiKey }
})

const key = (over: Partial<ApiKey>): ApiKey => ({
  _id: 'key_1',
  apiKey: 'tb_live_abcd1234******',
  name: 'Phone key',
  createdAt: ago(24 * 30),
  ...over,
})

const TWO_DEVICES =
  '2 devices used this key in the last 7 days. They stop working with textbee until you enter a new key in the textbee app on each one.'

const openRevokeDialog = async () => {
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'API key actions' }))
  await user.click(await screen.findByRole('menuitem', { name: 'Revoke' }))
  const dialog = await screen.findByRole('dialog', { name: 'Revoke API key?' })
  return { user, dialog }
}

beforeEach(() => {
  webhooks = []
  refetch.mockReset()
  refetch.mockResolvedValue({ isError: false })
  revokeApiKey.mockReset()
})

describe('ApiKeys revoke dialog', () => {
  it('names the devices that use the key', async () => {
    apiKeys = [
      key({
        devices: [
          { _id: 'device_1', brand: 'Google', model: 'Pixel 8', name: 'Office phone', lastHeartbeat: ago(2) },
          { _id: 'device_2', brand: 'Samsung', model: 'Galaxy S23', lastHeartbeat: ago(5) },
        ],
      }),
    ]
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    const warning = await within(dialog).findByText(TWO_DEVICES)
    expect(warning).toBeInTheDocument()
    const list = within(dialog).getByRole('list')
    expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    expect(within(list).getByText('Office phone (Google Pixel 8)').closest('li')).toHaveTextContent(
      'last seen 2h ago'
    )
    expect(within(list).getByText('Samsung Galaxy S23').closest('li')).toHaveTextContent(
      'last seen 5h ago'
    )
    // Plain text: nothing in the list takes focus
    expect(list.querySelector('[tabindex], time, button, a')).toBeNull()
    expect(dialog.getAttribute('aria-describedby')?.split(' ')).toContain(warning.id)
  })

  it('focuses Cancel first, as before', async () => {
    apiKeys = [key({ devices: [{ _id: 'device_1', model: 'Pixel 8', lastHeartbeat: ago(1) }] })]
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  })

  it('reads the devices from the list refetched when Revoke is clicked', async () => {
    apiKeys = [key({ devices: [] })]
    refetch.mockImplementation(() => {
      apiKeys = [
        key({
          devices: [
            { _id: 'device_1', model: 'Pixel 8', lastHeartbeat: ago(1) },
            { _id: 'device_2', model: 'Pixel 7', lastHeartbeat: ago(1) },
          ],
        }),
      ]
      return Promise.resolve()
    })
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    expect(refetch).toHaveBeenCalledTimes(1)
    expect(await within(dialog).findByText(TWO_DEVICES)).toBeInTheDocument()
  })

  it('names a device with no name, brand or model as an unnamed device', async () => {
    apiKeys = [key({ devices: [{ _id: 'device_1', lastHeartbeat: ago(1) }] })]
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    expect(
      await within(dialog).findByText(
        '1 device used this key in the last 7 days. It stops working with textbee until you enter a new key in the textbee app on it.'
      )
    ).toBeInTheDocument()
    expect(within(dialog).getByText('Unnamed device')).toBeInTheDocument()
  })

  it('revokes the key from the button while the warning shows', async () => {
    apiKeys = [
      key({
        _id: 'key_9',
        devices: [
          { _id: 'device_1', model: 'Pixel 8', lastHeartbeat: ago(1) },
          { _id: 'device_2', model: 'Pixel 7', lastHeartbeat: ago(1) },
        ],
      }),
    ]
    render(<ApiKeys />)

    const { user, dialog } = await openRevokeDialog()
    expect(await within(dialog).findByText(TWO_DEVICES)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Revoke key' }))
    expect(revokeApiKey).toHaveBeenCalledWith('key_9', expect.any(Object))
  })

  it('stays as before when no device uses the key', async () => {
    apiKeys = [key({ devices: [] })]
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Revoke key' })).toBeEnabled()
    )
    expect(within(dialog).queryByText(/used this key/)).not.toBeInTheDocument()
    expect(within(dialog).getByText(/Revoking immediately stops this key/)).toBeInTheDocument()
  })

  it('stays as before for a key from an older API with no devices field', async () => {
    apiKeys = [key({})]
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Revoke key' })).toBeEnabled()
    )
    expect(within(dialog).queryByText(/used this key/)).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('list')).not.toBeInTheDocument()
  })

  it('waits for the refetched list before the key can be revoked', async () => {
    apiKeys = [
      key({
        devices: [
          { _id: 'device_1', model: 'Pixel 8', lastHeartbeat: ago(1) },
          { _id: 'device_2', model: 'Pixel 7', lastHeartbeat: ago(1) },
        ],
      }),
    ]
    let finishRefetch: (value: { isError: boolean }) => void = () => {}
    refetch.mockReturnValue(
      new Promise((resolve) => {
        finishRefetch = resolve
      })
    )
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    expect(within(dialog).getByRole('button', { name: 'Revoke key' })).toBeDisabled()
    expect(
      within(dialog).getByText('Checking which devices use this key...')
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(TWO_DEVICES)).not.toBeInTheDocument()

    finishRefetch({ isError: false })

    expect(await within(dialog).findByText(TWO_DEVICES)).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Revoke key' })).toBeEnabled()
    expect(
      within(dialog).queryByText('Checking which devices use this key...')
    ).not.toBeInTheDocument()
  })

  it('says when the devices could not be checked, offers a retry and still allows revoking', async () => {
    apiKeys = [
      key({
        devices: [
          { _id: 'device_1', model: 'Pixel 8', lastHeartbeat: ago(1) },
          { _id: 'device_2', model: 'Pixel 7', lastHeartbeat: ago(1) },
        ],
      }),
    ]
    refetch.mockRejectedValueOnce(new Error('Network Error'))
    render(<ApiKeys />)

    const { user, dialog } = await openRevokeDialog()
    expect(
      await within(dialog).findByText(
        'Could not check which devices use this key. Try again.'
      )
    ).toBeInTheDocument()
    expect(within(dialog).queryByText(TWO_DEVICES)).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Revoke key' })).toBeEnabled()

    await user.click(within(dialog).getByRole('button', { name: 'Try again' }))

    expect(refetch).toHaveBeenCalledTimes(2)
    expect(await within(dialog).findByText(TWO_DEVICES)).toBeInTheDocument()
  })

  it('treats a refetch that ends in an error as a failed check', async () => {
    apiKeys = [key({ devices: [] })]
    refetch.mockResolvedValueOnce({ isError: true })
    render(<ApiKeys />)

    const { dialog } = await openRevokeDialog()
    expect(
      await within(dialog).findByText(
        'Could not check which devices use this key. Try again.'
      )
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Revoke key' })).toBeEnabled()
  })
})

describe('ApiKeys key format', () => {
  it('shows the key as first 8, dots and last 4 on every screen size', () => {
    apiKeys = [key({ keyTail: 'Zr4m', usageCount: 3, lastUsedAt: ago(48) })]
    render(<ApiKeys />)

    expect(screen.getByText('tb_live_••••Zr4m')).toBeInTheDocument()
    expect(screen.queryByText(/\*/)).not.toBeInTheDocument()
    // Phones show the use time at the right of the key
    expect(screen.getByText(/^Used/)).toHaveTextContent('Used 2d ago')
    expect(screen.getByText(/^Used/)).toHaveClass('md:hidden', 'ml-auto')
  })

  it('shows no last part for an older key without a tail, and says never used', () => {
    apiKeys = [key({})]
    render(<ApiKeys />)

    expect(screen.getByText('tb_live_••••')).toBeInTheDocument()
    expect(screen.getByText('Never used')).toHaveClass('md:hidden')
  })

  it('names the revoked key in the same format', async () => {
    apiKeys = [key({ devices: [], keyTail: 'Zr4m' })]
    revokeApiKey.mockImplementation((_id, options) => options?.onSuccess?.())
    render(<ApiKeys />)

    const { user, dialog } = await openRevokeDialog()
    await user.click(within(dialog).getByRole('button', { name: 'Revoke key' }))
    expect(toast).toHaveBeenCalledWith({
      title: 'API key "tb_live_••••Zr4m" has been revoked',
    })
  })
})

describe('ApiKeys connected apps', () => {
  const CONNECTED_AT = ago(24 * 3)
  const claude = key({
    _id: 'app_1',
    name: 'Claude',
    source: 'app-connection',
    createdAt: CONNECTED_AT,
    usageCount: 4,
    lastUsedAt: ago(2),
    app: { name: 'Claude', confirmed: true, kind: 'known', returnHost: 'claude.ai' },
  })
  const cline = key({
    _id: 'app_2',
    name: 'Cline (unconfirmed)',
    source: 'app-connection',
    app: { name: 'Cline', confirmed: false, kind: 'local', returnHost: 'localhost' },
  })
  const own = key({ _id: 'own_1', name: 'Server key' })

  it('groups apps under their own heading with the help line', () => {
    apiKeys = [own, claude, cline]
    render(<ApiKeys />)

    const group = screen.getByRole('group', { name: 'Connected apps' })
    expect(within(group).getByText('Apps you allowed to use your account.')).toBeInTheDocument()
    expect(within(group).getByText('Claude')).toBeInTheDocument()
    expect(within(group).getByText('Verified')).toBeInTheDocument()
    expect(within(group).getByText(/Last used/)).toHaveTextContent('Last used 2 hours ago')
    expect(
      within(group).getByText(`Connected ${shortDate(CONNECTED_AT)}`)
    ).toBeInTheDocument()
    expect(within(group).getByText('Cline (unconfirmed)')).toBeInTheDocument()
    expect(within(group).getByText(/Not used yet/)).toBeInTheDocument()
    expect(within(group).getAllByText('Verified')).toHaveLength(1)
    expect(
      within(screen.getByRole('group', { name: /^Your API keys/ })).getByText('Server key')
    ).toBeInTheDocument()
    // Without a device key there is no device group
    expect(screen.queryByRole('group', { name: /^Device connections/ })).not.toBeInTheDocument()
  })

  it('shows the apps heading, and no own-keys heading, when apps are the only keys', () => {
    apiKeys = [claude]
    render(<ApiKeys />)
    const group = screen.getByRole('group', { name: 'Connected apps' })
    expect(within(group).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: /^Your API keys/ })).not.toBeInTheDocument()
    // The header counts own keys only
    expect(screen.getByText('API Keys').querySelector('span')).toHaveTextContent('0')
  })

  it('says what connected apps can do behind the info button', async () => {
    apiKeys = [claude]
    const user = userEvent.setup()
    render(<ApiKeys />)
    await user.click(screen.getByRole('button', { name: 'What connected apps can do' }))
    expect(
      await screen.findByRole('status', { name: 'What connected apps can do' })
    ).toHaveTextContent(
      'AI assistants, CRMs and other tools. They can send SMS, read your messages, and pause or cancel bulk sends. They can add, change or delete templates. They can add or change webhooks, and delete the ones they added. They cannot change your account, billing or API keys.'
    )
  })

  it('counts own keys only in the header', () => {
    apiKeys = [own, claude, cline]
    render(<ApiKeys />)
    expect(screen.getByText('API Keys').querySelector('span')).toHaveTextContent('1')
  })

  it('keeps the plain list without groups when there are only own keys', () => {
    apiKeys = [own]
    render(<ApiKeys />)
    expect(screen.queryByRole('group')).not.toBeInTheDocument()
    expect(screen.getByText('Server key')).toBeInTheDocument()
  })

  it('disconnects an app through the revoke route after a confirm', async () => {
    apiKeys = [own, claude]
    revokeApiKey.mockImplementation((_id, options) => options?.onSuccess?.())
    const user = userEvent.setup()
    render(<ApiKeys />)

    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect Claude?' })
    expect(dialog).toHaveTextContent(
      'Claude can no longer use your account. Webhooks it added keep running and can still send it your incoming messages. You can delete them under Webhooks.'
    )
    expect(within(dialog).getByRole('link', { name: 'Webhooks' })).toHaveAttribute(
      'href',
      '/dashboard/webhooks'
    )
    await user.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
    expect(revokeApiKey).toHaveBeenCalledWith('app_1', expect.any(Object))
    expect(toast).toHaveBeenCalledWith({ title: 'Claude disconnected' })
  })

  it('says that Zaps stop, and not that webhooks keep running, for the Zapier app only', async () => {
    const zapier = (isZapier: boolean) =>
      key({
        _id: 'app_3',
        name: 'Zapier',
        source: 'app-connection',
        app: { name: 'Zapier', confirmed: true, kind: 'known', returnHost: 'zapier.com', isZapier },
      })
    const user = userEvent.setup()
    const dialogText = async () => {
      await user.click(screen.getByRole('button', { name: 'Disconnect' }))
      return screen.findByRole('dialog', { name: 'Disconnect Zapier?' })
    }

    apiKeys = [own, zapier(true)]
    const { unmount } = render(<ApiKeys />)
    const dialog = await dialogText()
    expect(dialog).toHaveTextContent(
      'Zapier can no longer use your account. Zaps that start from textbee stop.'
    )
    expect(dialog).not.toHaveTextContent('keep running')
    expect(within(dialog).queryByRole('link', { name: 'Webhooks' })).not.toBeInTheDocument()
    unmount()

    // Another app with the same name
    apiKeys = [own, zapier(false)]
    render(<ApiKeys />)
    expect(await dialogText()).toHaveTextContent('Webhooks it added keep running')
  })

  it('says what Google Sheets can do, and names no webhooks when it is disconnected', async () => {
    apiKeys = [
      key({
        _id: 'app_6',
        name: 'Google Sheets',
        source: 'app-connection',
        appScope: 'sheets',
        app: {
          name: 'Google Sheets',
          confirmed: true,
          kind: 'known',
          returnHost: 'script.google.com',
        },
      }),
    ]
    render(<ApiKeys />)
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'What connected apps can do' }))
    expect(
      await screen.findByRole('status', { name: 'What connected apps can do' })
    ).toHaveTextContent(
      'Google Sheets can also start bulk sends, but it cannot change templates or webhooks.'
    )
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect Google Sheets?' })
    expect(dialog).toHaveTextContent('Google Sheets can no longer use your account.')
    expect(dialog).toHaveTextContent('Bulk sends it started or scheduled still go out.')
    expect(dialog).not.toHaveTextContent(/webhooks/i)
  })

  it('says that the other Google Sheets connections still work', async () => {
    const sheetsKey = (_id: string) =>
      key({ _id, name: 'Google Sheets', source: 'app-connection', appScope: 'sheets' })
    apiKeys = [sheetsKey('app_6'), sheetsKey('app_7')]
    render(<ApiKeys />)
    await userEvent.setup().click(screen.getAllByRole('button', { name: 'Disconnect' })[0])
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Your other Google Sheets connections still work.')
    expect(dialog).not.toHaveTextContent('Google Sheets can no longer use your account.')
  })

  const CHANGED = 'Webhooks whose address you changed keep running.'
  const changed = { _id: 'w1', isActive: true, zapierAddressChanged: true }
  it.each<[string, WebhookSubscription[] | undefined, boolean]>([
    ['the user changed the address of a Zapier webhook', [changed], true],
    ['the webhooks are not loaded', undefined, true],
    ['that webhook is off', [{ ...changed, isActive: false }], false],
    ['no address changed', [{ _id: 'w2', isActive: true }], false],
  ])('names the webhooks that keep running when %s', async (_name, list, shown) => {
    webhooks = list
    apiKeys = [
      key({
        _id: 'app_3',
        name: 'Zapier',
        source: 'app-connection',
        app: { name: 'Zapier', confirmed: true, kind: 'known', returnHost: 'zapier.com', isZapier: true },
      }),
    ]
    render(<ApiKeys />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect Zapier?' })
    const stops = 'Zapier can no longer use your account. Zaps that start from textbee stop.'
    expect(dialog).toHaveTextContent(shown ? `${stops} ${CHANGED}` : stops)
    if (!shown) expect(dialog).not.toHaveTextContent(CHANGED)
  })

  it('says that Zaps keep running while another Zapier key is live', async () => {
    const app = (_id: string, isZapier: boolean, over: Partial<ApiKey> = {}) =>
      key({
        ...over,
        _id,
        name: 'Zapier',
        source: 'app-connection',
        app: { name: 'Zapier', confirmed: true, kind: 'known', returnHost: 'zapier.com', isZapier },
      })
    const user = userEvent.setup()
    const dialogText = async () => {
      await user.click(screen.getAllByRole('button', { name: 'Disconnect' })[0])
      return screen.findByRole('dialog', { name: 'Disconnect Zapier?' })
    }

    apiKeys = [own, app('app_3', true), app('app_4', true)]
    const first = render(<ApiKeys />)
    const dialog = await dialogText()
    expect(dialog).toHaveTextContent(
      'This connection can no longer use your account. Zaps that start from textbee keep running until you disconnect every Zapier connection.'
    )
    expect(dialog).not.toHaveTextContent('Zaps that start from textbee stop.')
    first.unmount()

    // A revoked key does not keep the Zaps running
    apiKeys = [own, app('app_3', true), app('app_4', true, { revokedAt: ago(1) })]
    const second = render(<ApiKeys />)
    expect(await dialogText()).toHaveTextContent('Zaps that start from textbee stop.')
    second.unmount()

    // Nor does the key of another app
    apiKeys = [own, app('app_3', true), claude, app('app_5', false)]
    render(<ApiKeys />)
    expect(await dialogText()).toHaveTextContent('Zaps that start from textbee stop.')
  })

  it('quotes a name textbee cannot vouch for in the dialog', async () => {
    apiKeys = [own, cline]
    const user = userEvent.setup()
    render(<ApiKeys />)
    await user.click(screen.getByRole('button', { name: 'Disconnect' }))
    const dialog = await screen.findByRole('dialog', { name: 'Disconnect "Cline"?' })
    expect(dialog).toHaveTextContent(
      '"Cline" can no longer use your account. Webhooks it added keep running and can still send it your incoming messages.'
    )
  })
})
