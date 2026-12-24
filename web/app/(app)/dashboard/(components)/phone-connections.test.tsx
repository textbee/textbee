import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { API_BASE_URL, mockUser } from '@/test/fixtures'
import { queryKeys } from '@/lib/api/query-keys'
import {
  makeTestQueryClient,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
  within,
} from '@/test/render'
import ApiKeys from './api-keys/api-keys'
import DeviceList from './devices/device-list'

const NOW = new Date('2026-11-26T12:00:00.000Z')
const minutesAgo = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60 * 1000).toISOString()

const HAND_MADE = {
  _id: 'key_own',
  apiKey: 'tb_live_abcd1234******',
  keyTail: 'Zr4m',
  name: 'Production',
  status: 'active',
  createdAt: minutesAgo(60 * 24 * 40),
}

const PHONE_KEY = {
  _id: 'key_phone',
  apiKey: 'tb_live_phon1234******',
  name: 'Device sign-in: Pixel 8',
  status: 'active',
  source: 'device-link',
  createdAt: minutesAgo(60 * 24 * 2),
  linkedDevice: {
    _id: 'device_phone',
    name: 'Pixel 8',
    brand: 'Google',
    model: 'Pixel 8',
    lastHeartbeat: minutesAgo(5),
    enabled: true,
  },
}

const QUIET_PHONE_KEY = {
  ...PHONE_KEY,
  _id: 'key_quiet',
  linkedDevice: {
    _id: 'device_quiet',
    name: 'Shop phone',
    brand: 'samsung',
    model: 'SM-A346E',
    lastHeartbeat: minutesAgo(60 * 5),
    enabled: true,
  },
}

const ORPHAN_KEY = {
  ...PHONE_KEY,
  _id: 'key_orphan',
  linkedDevice: null,
}

type Calls = { revoked: string[]; deleted: string[] }

function mockKeys(active: unknown[], revoked: unknown[] = []): Calls {
  const calls: Calls = { revoked: [], deleted: [] }
  server.use(
    http.get(`${API_BASE_URL}/auth/api-keys`, ({ request }) => {
      const status = new URL(request.url).searchParams.get('status')
      return HttpResponse.json({ data: status === 'revoked' ? revoked : active })
    }),
    http.post(`${API_BASE_URL}/auth/api-keys/:id/revoke`, ({ params }) => {
      calls.revoked.push(String(params.id))
      return HttpResponse.json({ data: {} })
    }),
    http.delete(`${API_BASE_URL}/auth/api-keys/:id`, ({ params }) => {
      calls.deleted.push(String(params.id))
      return HttpResponse.json({ data: {} })
    })
  )
  return calls
}

function rowOf(text: string) {
  return screen.getByText(text).closest('div.flex.items-start') as HTMLElement
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('API keys list of an account with a phone sign-in key', () => {
  it('splits the keys into your keys and phone connections', async () => {
    mockKeys([HAND_MADE, PHONE_KEY, QUIET_PHONE_KEY])
    renderWithProviders(<ApiKeys />)

    // Each heading holds the desktop title and a shorter phone title; CSS shows one
    const own = await screen.findByRole('group', { name: /^Your API keys/ })
    expect(within(own).getByText('Your keys')).toHaveClass('md:hidden')
    expect(
      within(own).getByText('For your own code, scripts and integrations.')
    ).toBeInTheDocument()
    expect(within(own).getByText('Production')).toBeInTheDocument()
    expect(within(own).queryByText('Pixel 8')).not.toBeInTheDocument()

    const phones = screen.getByRole('group', { name: /^Device connections/ })
    expect(within(phones).getByText('Device sign-in keys')).toHaveClass('md:hidden')
    expect(
      within(phones).getByText(
        'Made by the textbee app when a device signs in. Each one works only on its own device.'
      )
    ).toBeInTheDocument()
    // The device name, not the key's own name
    expect(within(phones).getByText('Pixel 8')).toBeInTheDocument()
    expect(within(phones).queryByText('Device sign-in: Pixel 8')).not.toBeInTheDocument()
    expect(within(phones).getAllByText('Device')).toHaveLength(2)

    expect(rowOf('Pixel 8')).toHaveTextContent(
      'Google Pixel 8. Online·Connected 2 days ago'
    )
    expect(rowOf('Shop phone')).toHaveTextContent(
      'samsung SM-A346E. Last active 5 hours ago·Connected 2 days ago'
    )
    // The key in one format, with the device status as a chip on phones
    expect(within(rowOf('Production')).getByText('tb_live_••••Zr4m')).toBeInTheDocument()
    expect(within(rowOf('Pixel 8')).getByText('tb_live_••••')).toBeInTheDocument()
    expect(
      within(rowOf('Pixel 8')).getByText('Online', { selector: 'span' })
    ).toHaveClass('md:hidden', 'text-success')
    expect(
      within(rowOf('Shop phone')).getByText('Offline', { selector: 'span' })
    ).toHaveClass('md:hidden', 'text-warning')
    // The count in the title is of the user's own keys
    expect(screen.getByText('API Keys').textContent).toBe('API Keys1')
  })

  it('offers View device and Disconnect device, not Rename', async () => {
    mockKeys([HAND_MADE, PHONE_KEY])
    renderWithProviders(<ApiKeys />)
    await screen.findByText('Pixel 8')

    await userEvent.click(
      within(rowOf('Pixel 8')).getByRole('button', { name: 'API key actions' })
    )
    expect(
      await screen.findByRole('menuitem', { name: 'View device' })
    ).toHaveAttribute('href', '/dashboard#device-device_phone')
    expect(
      screen.getByRole('menuitem', { name: 'Disconnect device' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Rename' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'Revoke' })
    ).not.toBeInTheDocument()
  })

  it('disconnects a phone by revoking its key after the confirm dialog', async () => {
    const calls = mockKeys([HAND_MADE, PHONE_KEY])
    renderWithProviders(<ApiKeys />)
    await screen.findByText('Pixel 8')

    await userEvent.click(
      within(rowOf('Pixel 8')).getByRole('button', { name: 'API key actions' })
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Disconnect device' })
    )
    const dialog = await screen.findByRole('dialog', {
      name: 'Disconnect Pixel 8?',
    })
    expect(dialog).toHaveTextContent(
      'The device is turned off, unless another key is still in use on it. A device that is off stops sending and receiving SMS, and its waiting messages fail. To use it again, open the app and tap "Reconnect". Your own API keys are not changed.'
    )
    expect(calls.revoked).toEqual([])

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Disconnect device' })
    )
    await waitFor(() => expect(calls.revoked).toEqual(['key_phone']))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
  })

  it('shows a key of a deleted device as removed, with only Remove', async () => {
    const calls = mockKeys([HAND_MADE, ORPHAN_KEY])
    renderWithProviders(<ApiKeys />)

    expect(await screen.findByText('Device removed')).toBeInTheDocument()
    await userEvent.click(
      within(rowOf('Device removed')).getByRole('button', {
        name: 'API key actions',
      })
    )
    const remove = await screen.findByRole('menuitem', { name: 'Remove' })
    expect(
      screen.queryByRole('menuitem', { name: 'View device' })
    ).not.toBeInTheDocument()
    await userEvent.click(remove)
    // A confirm first; nothing is sent yet
    const dialog = await screen.findByRole('dialog', { name: 'Remove this key?' })
    expect(calls.revoked).toEqual([])
    const confirm = within(dialog).getByRole('button', { name: 'Remove' })
    await userEvent.click(confirm)
    await userEvent.click(confirm)
    await waitFor(() => expect(calls.deleted).toEqual(['key_orphan']))
    expect(calls.revoked).toEqual(['key_orphan'])
  })

  it('does not call a key without device details removed', async () => {
    const withoutDevice: Record<string, unknown> = { ...PHONE_KEY, _id: 'key_unknown' }
    delete withoutDevice.linkedDevice
    mockKeys([HAND_MADE, withoutDevice])
    renderWithProviders(<ApiKeys />)

    expect(await screen.findByText('Device sign-in: Pixel 8')).toBeInTheDocument()
    expect(screen.queryByText('Device removed')).not.toBeInTheDocument()
    await userEvent.click(
      within(rowOf('Device sign-in: Pixel 8')).getByRole('button', {
        name: 'API key actions',
      })
    )
    expect(
      await screen.findByRole('menuitem', { name: 'Disconnect device' })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('menuitem', { name: 'View device' })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('labels revoked phone keys in the revoked keys view', async () => {
    mockKeys(
      [HAND_MADE, PHONE_KEY],
      [
        {
          ...PHONE_KEY,
          _id: 'key_phone_old',
          name: 'Device sign-in: Old phone',
          status: 'revoked',
          revokedAt: minutesAgo(60),
        },
        { ...HAND_MADE, _id: 'key_old', name: 'Old key', revokedAt: minutesAgo(60) },
      ]
    )
    renderWithProviders(<ApiKeys />)
    await screen.findByText('Pixel 8')

    await userEvent.click(
      screen.getAllByRole('button', { name: /revoked keys/i })[0]
    )
    const dialog = await screen.findByRole('dialog', {
      name: 'Revoked API keys',
    })
    const phoneRow = (await within(dialog).findByText('Device sign-in: Old phone'))
      .parentElement as HTMLElement
    expect(within(phoneRow).getByText('Device')).toBeInTheDocument()
    const ownRow = within(dialog).getByText('Old key').parentElement as HTMLElement
    expect(within(ownRow).queryByText('Device')).not.toBeInTheDocument()
  })
})

describe('devices list for a phone connected by sign-in', () => {
  function mockDevices(devices: unknown[]) {
    server.use(
      http.get(`${API_BASE_URL}/gateway/devices`, () =>
        HttpResponse.json({ data: devices })
      )
    )
  }

  const SIGNED_IN = {
    _id: 'device_phone',
    name: 'Pixel 8',
    brand: 'Google',
    model: 'Pixel 8',
    enabled: true,
    lastHeartbeat: minutesAgo(5),
    appVersionCode: 23,
    apiKeySource: 'device-link',
    createdAt: minutesAgo(60 * 24 * 2),
  }

  const signInSettings = (enabled = true) =>
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
        HttpResponse.json({ data: { enabled, defaultTab: 'code' } })
      )
    )
  const SIGN_IN_HINT = 'Connected with Sign in with textbee. This device has its own key.'

  it('shows how the device is connected as an icon whose text opens on tap', async () => {
    mockDevices([SIGNED_IN])
    const { container } = renderWithProviders(<DeviceList />)
    const icon = await screen.findByRole('button', { name: 'How this device is connected' })
    expect(screen.queryByText(SIGN_IN_HINT)).not.toBeInTheDocument()
    await userEvent.click(icon)
    expect(await screen.findByText(SIGN_IN_HINT)).toBeInTheDocument()
    expect(screen.queryByText('Connected by phone sign-in')).not.toBeInTheDocument()
    // The target of "View device"
    expect(container.querySelector('#device-device_phone')).not.toBeNull()
  })

  it('opens the connection text from the keyboard', async () => {
    mockDevices([SIGNED_IN])
    renderWithProviders(<DeviceList />)
    const icon = await screen.findByRole('button', { name: 'How this device is connected' })
    icon.focus()
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByText(SIGN_IN_HINT)).toBeInTheDocument()
  })

  it('shows no connection icon for a device on a hand-made key', async () => {
    mockDevices([{ ...SIGNED_IN, apiKeySource: undefined }])
    renderWithProviders(<DeviceList />)
    await screen.findByText('Online')
    expect(
      screen.queryByRole('button', { name: 'How this device is connected' })
    ).not.toBeInTheDocument()
  })

  it('shows a device the dashboard disconnected as Disconnected, with the date on tap and Reconnect', async () => {
    signInSettings()
    const at = new Date(new Date().getFullYear(), 10, 27, 12).toISOString()
    mockDevices([
      {
        ...SIGNED_IN,
        enabled: false,
        apiKeyRevoked: true,
        disconnectedAt: at,
      },
    ])
    renderWithProviders(<DeviceList />)

    const status = await screen.findByRole('button', { name: 'Disconnected' })
    expect(screen.queryByText('Disabled')).not.toBeInTheDocument()
    await userEvent.click(status)
    expect(
      await screen.findByText(
        'Turned off on 27 Nov. This device cannot send or receive messages until you reconnect it.'
      )
    ).toBeInTheDocument()
    expect(
      screen.queryByText('Turned off. Reconnect it from the textbee app.')
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText('Disconnected. Open the app on the phone and tap Reconnect.')
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create API key' })).not.toBeInTheDocument()

    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('Reconnect Pixel 8 (Google Pixel 8)')
    expect(
      screen.getByText('Open the textbee app on Pixel 8 (Google Pixel 8). Tap Reconnect, or Sign in with textbee if the app shows that.')
    ).toBeInTheDocument()
  })

  it('offers Reconnect in every device menu while sign-in is on', async () => {
    signInSettings()
    mockDevices([SIGNED_IN])
    renderWithProviders(<DeviceList />)
    await screen.findByText('Online')
    // A working device has no Reconnect button on its row
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Device actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Reconnect' }))
    expect(await screen.findByRole('dialog')).toHaveTextContent('Reconnect Pixel 8')
  })

  it('offers Reconnect when the settings request fails', async () => {
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
        HttpResponse.json({ error: 'down' }, { status: 500 })
      )
    )
    const queryClient = makeTestQueryClient()
    mockDevices([{ ...SIGNED_IN, enabled: false, apiKeyRevoked: true, disconnectedAt: minutesAgo(10) }])
    renderWithProviders(<DeviceList />, { queryClient })
    await screen.findByRole('button', { name: 'Disconnected' })
    await waitFor(() =>
      expect(
        queryClient.getQueryState(queryKeys.deviceLinkSettings(mockUser.id))?.status
      ).toBe('error')
    )
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeInTheDocument()
  })

  it('offers no Reconnect while sign-in is off', async () => {
    signInSettings(false)
    mockDevices([{ ...SIGNED_IN, enabled: false, apiKeyRevoked: true, disconnectedAt: minutesAgo(10) }])
    renderWithProviders(<DeviceList />)
    const status = await screen.findByRole('button', { name: 'Disconnected' })
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument()
    )
    await userEvent.click(status)
    expect(
      await screen.findByText(
        /This device cannot send or receive messages until you reconnect it\. Reconnect it from the textbee app\.$/
      )
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Device actions' }))
    expect(screen.queryByRole('menuitem', { name: 'Reconnect' })).not.toBeInTheDocument()
  })

  it('shows the usual status without disconnectedAt', async () => {
    mockDevices([{ ...SIGNED_IN, enabled: false, disconnectedAt: null }])
    renderWithProviders(<DeviceList />)
    expect(await screen.findByText('Disabled')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Disconnected' })).not.toBeInTheDocument()
  })

  it('tells how to reconnect a disconnected phone instead of asking for a key', async () => {
    mockDevices([{ ...SIGNED_IN, apiKeyRevoked: true }])
    renderWithProviders(<DeviceList />)

    // One copy for desktop in the text column, one for phones across the card
    const notices = await screen.findAllByText(
      'Disconnected. Open the app on the phone and tap Reconnect.'
    )
    expect(notices).toHaveLength(2)
    expect(screen.getByText('Disconnected')).toBeInTheDocument()
    expect(screen.queryByText('API key revoked')).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Create API key' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'How this device is connected' })
    ).not.toBeInTheDocument()
  })

  it('shows Reconnect on the row of a device whose key no longer works', async () => {
    signInSettings()
    mockDevices([{ ...SIGNED_IN, apiKeyRevoked: true }])
    renderWithProviders(<DeviceList />)
    expect(await screen.findByRole('button', { name: 'Reconnect' })).toBeInTheDocument()
  })

  it('puts the revoked key notice right above Reconnect on phones, with the same edges', async () => {
    signInSettings()
    mockDevices([{ ...SIGNED_IN, apiKeyRevoked: true }])
    renderWithProviders(<DeviceList />)
    const reconnect = await screen.findByRole('button', { name: 'Reconnect' })
    const [desktop, phone] = screen
      .getAllByText('Disconnected. Open the app on the phone and tap Reconnect.')
      .map((text) => text.closest('div') as HTMLElement)

    expect(desktop).toHaveClass('max-md:hidden')
    expect(desktop.closest('div.min-w-0.flex-1')).not.toBeNull()
    expect(phone).toHaveClass('md:hidden', 'max-md:order-last', 'max-md:basis-full', 'max-md:mr-2.5')
    expect(phone.nextElementSibling).toBe(reconnect)
    expect(reconnect).toHaveClass('max-md:order-last', 'max-md:basis-full', 'max-md:mr-2.5')
  })

  it('puts Reconnect at the bottom of the card on phones, full width and 44px high', async () => {
    signInSettings()
    mockDevices([{ ...SIGNED_IN, apiKeyRevoked: true }])
    renderWithProviders(<DeviceList />)
    const reconnect = await screen.findByRole('button', { name: 'Reconnect' })
    expect(reconnect).toHaveClass(
      'max-md:order-last',
      'max-md:basis-full',
      'max-md:h-11',
      'max-md:text-warning'
    )
    expect(reconnect.parentElement).toHaveClass('max-md:flex-wrap')
  })
})
