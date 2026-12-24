import { afterEach, describe, expect, it, vi } from 'vitest'
import { forwardRef, useImperativeHandle } from 'react'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import DeviceList from './device-list'
import type { Device } from '@/lib/api'

// jsdom has no PointerEvent, so pointerType would never reach the handlers.
if (typeof window.PointerEvent === 'undefined') {
  class PointerEventPolyfill extends MouseEvent {
    pointerType: string
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init)
      this.pointerType = init.pointerType ?? ''
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent
}

const MINUTE_MS = 60 * 1000
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS).toISOString()

let devices: Device[] = []
const { setOfflineAlerts } = vi.hoisted(() => ({ setOfflineAlerts: vi.fn() }))
let subscription: unknown = undefined

vi.mock('@/lib/api', () => ({
  useDevices: () => ({ isPending: false, error: null, data: devices, refetch: vi.fn() }),
  useSubscription: () => ({ data: subscription }),
  useDeleteDevice: () => ({ mutate: vi.fn(), isPending: false }),
  useSetDefaultDevice: () => ({ mutate: vi.fn(), isPending: false }),
  useSetOfflineAlerts: () => ({ mutate: setOfflineAlerts, isPending: false }),
  useUpdateSimNumbers: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  // Sign-in off: the rows of today, without Reconnect
  useDeviceLinkSettings: () => ({ data: { enabled: false } }),
}))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('./add-device-dialog', () => {
  const AddDeviceDialog = forwardRef(() => null)
  AddDeviceDialog.displayName = 'AddDeviceDialog'
  return { default: AddDeviceDialog }
})
const { openGenerateApiKey } = vi.hoisted(() => ({ openGenerateApiKey: vi.fn() }))
vi.mock('../api-keys/generate-api-key', () => {
  const GenerateApiKey = forwardRef((_props, ref) => {
    useImperativeHandle(ref, () => ({ open: openGenerateApiKey }))
    return null
  })
  GenerateApiKey.displayName = 'GenerateApiKey'
  return { default: GenerateApiKey }
})

const device = (over: Partial<Device>): Device =>
  ({
    _id: 'device_1',
    brand: 'Google',
    model: 'Pixel 8',
    enabled: true,
    createdAt: ago(60 * 24 * 30),
    ...over,
  }) as Device

const row = (name: RegExp) =>
  screen.getByRole('heading', { name }).closest('div.min-w-0.flex-1') as HTMLElement

describe('DeviceList presence', () => {
  it('hides last seen while the device is online', () => {
    devices = [device({ lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Online' })).toBeInTheDocument()
    expect(within(r).queryByText(/Last seen/)).not.toBeInTheDocument()
  })

  it('hides last seen up to the end of the online window', () => {
    devices = [device({ lastHeartbeat: ago(64.5) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Online' })).toBeInTheDocument()
    expect(within(r).queryByText(/Last seen/)).not.toBeInTheDocument()
  })

  it('switches to offline with last seen just past the window', () => {
    devices = [device({ lastHeartbeat: ago(66) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Offline' })).toBeInTheDocument()
    expect(within(r).getByText(/Last seen/)).toHaveTextContent('Last seen 1 hour ago')
  })

  it('shows last seen for an offline device', () => {
    devices = [device({ lastHeartbeat: ago(60 * 5) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Offline' })).toBeInTheDocument()
    expect(within(r).getByText(/Last seen/)).toHaveTextContent('Last seen 5 hours ago')
  })

  it('keeps a disabled device labelled disabled, without last seen in the row', () => {
    devices = [device({ enabled: false, lastHeartbeat: ago(1) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Disabled' })).toBeInTheDocument()
    expect(within(r).queryByText('Online')).not.toBeInTheDocument()
    expect(within(r).queryByText(/Last seen/)).not.toBeInTheDocument()
  })

  it('says an old build needs a newer app for online status', () => {
    devices = [device({ lastHeartbeat: null, appVersionCode: 14, appVersionName: '2.5.0' })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Enabled' })).toBeInTheDocument()
    expect(within(r).queryByText('Offline')).not.toBeInTheDocument()
    expect(within(r).queryByText(/Last seen/)).not.toBeInTheDocument()
    expect(within(r).getByText('Online status needs app 2.7.0+')).toBeInTheDocument()
  })

  it('says the same when no app version is on record', () => {
    devices = [device({ lastHeartbeat: null })]
    render(<DeviceList />)

    expect(
      within(row(/Pixel 8/)).getByText('Online status needs app 2.7.0+')
    ).toBeInTheDocument()
  })

  it('shows no old-app notice for a build that sends status updates', () => {
    devices = [device({ lastHeartbeat: null, appVersionCode: 16, appVersionName: '2.7.0' })]
    render(<DeviceList />)

    expect(
      within(row(/Pixel 8/)).queryByText(/Online status needs app/)
    ).not.toBeInTheDocument()
  })

  it('shows no old-app notice for a current build that has not reported yet', () => {
    devices = [device({ lastHeartbeat: null, appVersionCode: 9999 })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Enabled' })).toBeInTheDocument()
    expect(within(r).queryByText(/Online status needs app/)).not.toBeInTheDocument()
  })

  it('explains the status when the label is tapped', async () => {
    devices = [device({ lastHeartbeat: ago(60 * 5) })]
    render(<DeviceList />)

    fireEvent.click(within(row(/Pixel 8/)).getByRole('button', { name: 'Offline' }))
    expect(await screen.findByText(/^Not seen for 5 hours\./)).toBeInTheDocument()
  })
})

describe('DeviceList push label', () => {
  const open = async (over: Partial<Device>) => {
    devices = [device({ lastHeartbeat: ago(5), appVersionCode: 27, ...over })]
    render(<DeviceList />)
    fireEvent.click(within(row(/Pixel 8/)).getByRole('button', { name: 'No push' }))
  }
  const label = (over: Partial<Device>) => {
    devices = [device({ lastHeartbeat: ago(5), appVersionCode: 27, ...over })]
    render(<DeviceList />)
    return within(row(/Pixel 8/)).queryByRole('button', { name: 'No push' })
  }

  it('says how a device without push gets its messages', async () => {
    await open({ deliveryMode: 'poll', appStateInfo: { stickyNotificationEnabled: true } })
    expect(
      await screen.findByText(
        'This device checks for messages often, about every minute by default. Sending can take a little longer.'
      )
    ).toBeInTheDocument()
  })

  it.each([
    [60, 'about every minute.'],
    [90, 'about every 90 seconds.'],
    [300, 'about every 5 minutes.'],
  ])('names the interval in force: %s seconds', async (pollIntervalSeconds, text) => {
    await open({ deliveryMode: 'poll', pollIntervalSeconds })
    expect(await screen.findByText(new RegExp(`checks for messages ${text}`))).toBeInTheDocument()
  })

  it.each([
    [
      'the notification is off',
      { appStateInfo: { stickyNotificationEnabled: false } },
      'This device checks for messages about every 30 minutes. To send faster, keep the textbee notification on.',
    ],
    [
      'a faster build is published',
      { appVersionCode: 26, latestAppVersionCode: 27 },
      'This device checks for messages about every 30 minutes. To send faster, update the textbee app and keep its notification on.',
    ],
    [
      'no faster build is published yet',
      { appVersionCode: 26, latestAppVersionCode: 26 },
      'This device checks for messages about every 30 minutes. Sending can take longer.',
    ],
    [
      'the server sets another interval',
      { appVersionCode: 26, periodicJobMinutes: 60 },
      'This device checks for messages about every 60 minutes. Sending can take longer.',
    ],
    [
      'the device is offline',
      { lastHeartbeat: ago(300) },
      'This device has no push. It gets waiting messages when it is online again.',
    ],
  ])('has its own text when %s', async (_name, over, text) => {
    await open({ deliveryMode: 'poll', ...over })
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('says what to do when no message can reach the device', async () => {
    await open({ deliveryMode: 'none' })
    expect(
      await screen.findByText(/If that does not help, contact support\.$/)
    ).toBeInTheDocument()
  })

  it.each([
    ['a push device', { deliveryMode: 'push' }],
    ['an older API', {}],
    ['a disabled device', { deliveryMode: 'poll', enabled: false }],
    ['a revoked key', { deliveryMode: 'poll', apiKeyRevoked: true }],
    ['a device that has not reported yet', { deliveryMode: 'none', lastHeartbeat: null }],
  ] as [string, Partial<Device>][])('shows no label for %s', (_name, over) => {
    expect(label(over)).not.toBeInTheDocument()
  })
})

describe('DeviceList status explanation', () => {
  const hint = /^Not seen for 5 hours\./
  const status = () => {
    devices = [device({ lastHeartbeat: ago(60 * 5) })]
    render(<DeviceList />)
    return within(row(/Pixel 8/)).getByRole('button', { name: 'Offline' })
  }

  it('opens on mouse hover and closes when the mouse leaves', async () => {
    const btn = status()
    fireEvent.pointerEnter(btn, { pointerType: 'mouse' })
    expect(await screen.findByText(hint)).toBeInTheDocument()
    fireEvent.pointerLeave(btn, { pointerType: 'mouse' })
    await waitFor(() => expect(screen.queryByText(hint)).not.toBeInTheDocument())
  })

  it('stays open when the hovering mouse clicks', async () => {
    const btn = status()
    fireEvent.pointerEnter(btn, { pointerType: 'mouse' })
    fireEvent.pointerDown(btn, { pointerType: 'mouse' })
    fireEvent.click(btn, { detail: 1 })
    expect(await screen.findByText(hint)).toBeInTheDocument()
  })

  it('opens from the keyboard after an earlier hover', async () => {
    const btn = status()
    fireEvent.pointerEnter(btn, { pointerType: 'mouse' })
    fireEvent.pointerLeave(btn, { pointerType: 'mouse' })
    await waitFor(() => expect(screen.queryByText(hint)).not.toBeInTheDocument())
    fireEvent.click(btn, { detail: 0 })
    expect(await screen.findByText(hint)).toBeInTheDocument()
  })

  it('does not open on a touch pointerenter, only on the tap', async () => {
    const btn = status()
    fireEvent.pointerEnter(btn, { pointerType: 'touch' })
    expect(screen.queryByText(hint)).not.toBeInTheDocument()
    fireEvent.pointerDown(btn, { pointerType: 'touch' })
    fireEvent.click(btn, { detail: 1 })
    expect(await screen.findByText(hint)).toBeInTheDocument()
  })

  it('links the open explanation to the label for screen readers', async () => {
    const btn = status()
    fireEvent.click(btn, { detail: 0 })
    const content = await screen.findByRole('status', { name: 'Status details' })
    expect(btn).toHaveAttribute('aria-describedby', content.id)
  })
})

describe('DeviceList row layout', () => {
  it('shows the full device ID', () => {
    devices = [device({ _id: '6720f1c9a4be2d0013a1b2c3', lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    expect(
      within(row(/Pixel 8/)).getByText('6720f1c9a4be2d0013a1b2c3', { selector: 'code' })
    ).toBeInTheDocument()
  })

  it('keeps the name on its own line, apart from the tags', () => {
    devices = [
      device({
        brand: 'Xiaomi',
        model: 'Redmi Note 12 Pro+ 5G',
        isDefault: true,
        lastHeartbeat: ago(5),
      }),
    ]
    render(<DeviceList />)

    const heading = screen.getByRole('heading', { name: /Redmi Note 12 Pro\+ 5G/ })
    // Desktop wraps the name; only phones cut it to one line
    expect(heading.className.split(' ')).not.toContain('truncate')
    expect(heading).toHaveClass('max-md:truncate')
    expect(within(heading).queryByText('Default')).not.toBeInTheDocument()
    expect(within(row(/Redmi Note/)).getByText('Default')).toBeInTheDocument()
  })
})

describe('DeviceList phone layout', () => {
  it('puts the model and the full short app version under the name', () => {
    devices = [
      device({
        name: 'A346E',
        brand: 'samsung',
        model: 'SM-A346E',
        appVersionCode: 23,
        appVersionName: '2.11.0',
        lastHeartbeat: ago(5),
      }),
    ]
    render(<DeviceList />)

    // Desktop keeps "A346E (samsung SM-A346E)"; phones hide the part in brackets
    const heading = screen.getByRole('heading', { name: 'A346E (samsung SM-A346E)' })
    expect(within(heading).getByText(/samsung SM-A346E/)).toHaveClass('max-md:hidden')
    // A name cut on a phone can still be read in full
    expect(heading).toHaveAttribute('title', 'A346E (samsung SM-A346E)')
    const sub = within(row(/A346E/)).getByText(/^samsung SM-A346E ·/)
    expect(sub).toHaveTextContent('samsung SM-A346E · App 2.11.0')
    expect(sub).toHaveClass('md:hidden')
  })

  it('shows only the app version under a device without its own name', () => {
    devices = [device({ appVersionCode: 23, appVersionName: '2.11.0', lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    expect(within(row(/Pixel 8/)).getByText(/^App/, { selector: 'p' })).toHaveTextContent(
      /^App 2\.11\.0$/
    )
  })

  it('says when the app version is unknown', () => {
    devices = [device({ lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    expect(within(row(/Pixel 8/)).getByText(/^App/, { selector: 'p' })).toHaveTextContent(
      'App version unknown'
    )
  })

  it('puts the status beside the tags as a chip', () => {
    devices = [device({ isDefault: true, lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    const status = within(r).getByRole('button', { name: 'Online' })
    expect(status).toHaveClass('max-md:rounded-full', 'max-md:bg-success/10')
    const tagsRow = within(r).getByText('Default').closest('div.max-md\\:flex') as HTMLElement
    expect(tagsRow).toContainElement(status)
  })

  it('shortens the ID in the middle and copies all of it', () => {
    const writeText = vi.fn()
    Object.assign(navigator, { clipboard: { writeText } })
    devices = [device({ _id: '6a081173e3544f0d897a9046', lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    // Screen readers get the full ID, not the shortened one
    expect(within(r).getByText('6a0811…9046')).toHaveAttribute('aria-hidden', 'true')
    expect(within(r).getByText('6a081173e3544f0d897a9046', { selector: 'span' })).toHaveClass(
      'sr-only',
      'md:hidden'
    )
    expect(
      within(r).getByText('6a081173e3544f0d897a9046', { selector: 'code' })
    ).toHaveClass('max-md:hidden')
    fireEvent.click(within(r).getByRole('button', { name: 'Copy device ID' }))
    expect(writeText).toHaveBeenCalledWith('6a081173e3544f0d897a9046')
  })
})

describe('DeviceList SIM numbers', () => {
  it('lists saved numbers under the device ID, only for slots with one', () => {
    devices = [
      device({
        lastHeartbeat: ago(5),
        simNumbers: [
          { slotIndex: 1, phoneNumber: '+15555550177' },
          { slotIndex: 0, phoneNumber: '+15555550123' },
          { slotIndex: 2, phoneNumber: '' },
        ],
      }),
    ]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByText('+15555550123').parentElement).toHaveTextContent(
      'SIM 1 +15555550123'
    )
    expect(within(r).getByText('+15555550177').parentElement).toHaveTextContent(
      'SIM 2 +15555550177'
    )
    expect(within(r).queryByText(/SIM 3/)).not.toBeInTheDocument()
  })

  it('shows no line when no number is saved', () => {
    devices = [device({ lastHeartbeat: ago(5), simNumbers: [] })]
    render(<DeviceList />)

    expect(within(row(/Pixel 8/)).queryByText(/^SIM \d/)).not.toBeInTheDocument()
  })
})

const REVOKED_HELP =
  'Create a new API key. Then open the textbee app on this phone, enter or scan the new key and save it. If you no longer use this phone, delete it.'

describe('DeviceList revoked API key', () => {
  it('shows the revoked key in place of the status, with help and a way to create a key', () => {
    devices = [device({ lastHeartbeat: ago(60 * 5), apiKeyRevoked: true })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByText('API key revoked')).toBeInTheDocument()
    expect(within(r).queryByRole('button', { name: 'Offline' })).not.toBeInTheDocument()
    expect(within(r).getByText(REVOKED_HELP)).toBeInTheDocument()

    openGenerateApiKey.mockClear()
    fireEvent.click(within(r).getByRole('button', { name: 'Create API key' }))
    expect(openGenerateApiKey).toHaveBeenCalledTimes(1)
  })

  it('keeps the short last seen time for phones next to the revoked label', () => {
    devices = [device({ lastHeartbeat: ago(60 * 5), apiKeyRevoked: true })]
    render(<DeviceList />)

    const label = within(row(/Pixel 8/)).getByText('API key revoked')
    const compact = label.nextElementSibling as HTMLElement
    expect(compact).toHaveClass('md:hidden')
    expect(compact).toHaveTextContent('5h ago')
  })

  it('shows the usual status for a device whose key is fine', () => {
    devices = [device({ lastHeartbeat: ago(5), apiKeyRevoked: false })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Online' })).toBeInTheDocument()
    expect(within(r).queryByText('API key revoked')).not.toBeInTheDocument()
    expect(within(r).queryByRole('button', { name: 'Create API key' })).not.toBeInTheDocument()
  })

  it('keeps a disabled device labelled disabled and still shows the help line', () => {
    devices = [device({ enabled: false, lastHeartbeat: ago(60 * 5), apiKeyRevoked: true })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Disabled' })).toBeInTheDocument()
    expect(within(r).queryByText('API key revoked')).not.toBeInTheDocument()
    expect(within(r).getByText(REVOKED_HELP)).toBeInTheDocument()
    expect(within(r).getByRole('button', { name: 'Create API key' })).toBeInTheDocument()
  })

  it('shows both boxes for a device that is outdated and has a revoked key', () => {
    devices = [
      device({
        lastHeartbeat: ago(60 * 5),
        appVersionCode: 14,
        appVersionName: '2.5.0',
        apiKeyRevoked: true,
      }),
    ]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByText(REVOKED_HELP)).toBeInTheDocument()
    expect(within(r).getByText(/Update available/)).toBeInTheDocument()
  })
})

describe('DeviceList at the device limit', () => {
  const atLimit = (status: string) => ({ plan: { name: 'pro' }, status, usage: { deviceLimit: 1 } })

  afterEach(() => {
    subscription = undefined
  })

  it('offers an upgrade to a healthy account', () => {
    devices = [device({})]
    subscription = atLimit('active')
    render(<DeviceList />)

    expect(screen.getByRole('link', { name: 'Upgrade plan' })).toHaveAttribute(
      'href',
      'https://textbee.dev/pricing'
    )
  })

  it.each(['past_due', 'unpaid', 'incomplete'])('shows the limit without an upgrade when %s', (status) => {
    devices = [device({})]
    subscription = atLimit(status)
    render(<DeviceList />)

    expect(screen.getByText(/You've reached your plan's limit of/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Upgrade plan' })).not.toBeInTheDocument()
  })
})

describe('DeviceList offline alerts', () => {
  afterEach(() => setOfflineAlerts.mockReset())

  const openMenu = () => {
    const trigger = screen.getByRole('button', { name: 'Device actions' })
    fireEvent.keyDown(trigger, { key: 'Enter' })
    return screen.findByRole('menuitemcheckbox', { name: 'Offline alerts' })
  }

  it('shows the switch on when the device has no setting', async () => {
    devices = [device({ lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    expect(await openMenu()).toHaveAttribute('aria-checked', 'true')
  })

  it('turns alerts off for a device that has them on', async () => {
    devices = [device({ lastHeartbeat: ago(5), offlineAlertsEnabled: true })]
    render(<DeviceList />)

    fireEvent.click(await openMenu())

    await waitFor(() =>
      expect(setOfflineAlerts).toHaveBeenCalledWith(
        { id: 'device_1', enabled: false },
        expect.anything()
      )
    )
  })

  it('turns alerts on for a device that has them off', async () => {
    devices = [device({ lastHeartbeat: ago(5), offlineAlertsEnabled: false })]
    render(<DeviceList />)

    const item = await openMenu()
    expect(item).toHaveAttribute('aria-checked', 'false')
    fireEvent.click(item)

    await waitFor(() =>
      expect(setOfflineAlerts).toHaveBeenCalledWith(
        { id: 'device_1', enabled: true },
        expect.anything()
      )
    )
  })
})
