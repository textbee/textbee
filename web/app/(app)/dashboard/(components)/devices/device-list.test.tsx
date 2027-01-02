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
  it('shows an online device without a time', () => {
    devices = [device({ lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Online' })).toBeInTheDocument()
    expect(within(r).queryByText(/Offline|ago/)).not.toBeInTheDocument()
  })

  it('stays online up to the end of the online window', () => {
    devices = [device({ lastHeartbeat: ago(64.5) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Online' })).toBeInTheDocument()
  })

  it.each([
    [66, '1 hour'],
    [60 * 5, '5 hours'],
  ])('says how long a device is offline and what to do: %s minutes', (minutes, time) => {
    devices = [device({ lastHeartbeat: ago(minutes) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: `Offline for ${time}` })).toBeInTheDocument()
    expect(
      within(r).getByText('Open the textbee app on this device to bring it back.')
    ).toBeInTheDocument()
  })

  it('keeps a disabled device labelled disabled, with the next step', () => {
    devices = [device({ enabled: false, lastHeartbeat: ago(1) })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Disabled' })).toBeInTheDocument()
    expect(within(r).queryByText('Online')).not.toBeInTheDocument()
    expect(
      within(r).getByText('Turn on the gateway in the textbee app on this device.')
    ).toBeInTheDocument()
  })

  it('says an old build needs a newer app for online status', () => {
    devices = [device({ lastHeartbeat: null, appVersionCode: 14, appVersionName: '2.5.0' })]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).getByRole('button', { name: 'Enabled' })).toBeInTheDocument()
    expect(within(r).queryByText(/Offline/)).not.toBeInTheDocument()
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

    fireEvent.click(within(row(/Pixel 8/)).getByRole('button', { name: 'Offline for 5 hours' }))
    expect(await screen.findByText(/^Not seen for 5 hours\./)).toBeInTheDocument()
  })
})

describe('DeviceList sending label', () => {
  const open = async (over: Partial<Device>, name = 'Slower sending') => {
    devices = [device({ lastHeartbeat: ago(5), appVersionCode: 27, ...over })]
    render(<DeviceList />)
    fireEvent.click(within(row(/Pixel 8/)).getByRole('button', { name }))
  }
  const label = (over: Partial<Device>) => {
    devices = [device({ lastHeartbeat: ago(5), appVersionCode: 27, ...over })]
    render(<DeviceList />)
    return within(row(/Pixel 8/)).queryByRole('button', {
      name: /Slower sending|Cannot send/,
    })
  }

  it('says how long a device without push can take to send', async () => {
    await open({ deliveryMode: 'poll', appStateInfo: { stickyNotificationEnabled: true } })
    expect(
      await screen.findByText('Messages from this device can take a few minutes to send.')
    ).toBeInTheDocument()
  })

  it.each([
    [60, 'a few minutes'],
    [300, 'a few minutes'],
    [900, '15 minutes or more'],
  ])('follows the interval in force: %s seconds', async (pollIntervalSeconds, text) => {
    await open({ deliveryMode: 'poll', pollIntervalSeconds })
    expect(
      await screen.findByText(`Messages from this device can take ${text} to send.`)
    ).toBeInTheDocument()
  })

  it.each([
    [
      'the notification is off',
      { appStateInfo: { stickyNotificationEnabled: false } },
      'Messages from this device can take 30 minutes or more to send. To send faster, turn on the textbee notification in the app.',
    ],
    [
      'a faster build is published',
      { appVersionCode: 26, latestAppVersionCode: 27 },
      'Messages from this device can take 30 minutes or more to send. To send faster, update the textbee app and keep its notification on.',
    ],
    [
      'no faster build is published yet',
      { appVersionCode: 26, latestAppVersionCode: 26 },
      'Messages from this device can take 30 minutes or more to send.',
    ],
    [
      'the server sets another interval',
      { appVersionCode: 26, periodicJobMinutes: 60 },
      'Messages from this device can take 60 minutes or more to send.',
    ],
    [
      'the device is offline',
      { lastHeartbeat: ago(300) },
      'This device is offline. It sends waiting messages when it is online again.',
    ],
  ])('has its own text when %s', async (_name, over, text) => {
    await open({ deliveryMode: 'poll', ...over })
    expect(await screen.findByText(text)).toBeInTheDocument()
  })

  it('says what to do when no message can reach the device', async () => {
    await open({ deliveryMode: 'none' }, 'Cannot send')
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
    return within(row(/Pixel 8/)).getByRole('button', { name: 'Offline for 5 hours' })
  }

  it('opens on mouse hover and closes when the mouse leaves', async () => {
    const btn = status()
    fireEvent.pointerEnter(btn, { pointerType: 'mouse' })
    expect(await screen.findByText(hint)).toBeInTheDocument()
    fireEvent.pointerLeave(btn, { pointerType: 'mouse' })
    await waitFor(() => expect(screen.queryByText(hint)).not.toBeInTheDocument())
  })

  it('leaves the focus alone when the mouse goes on to the next popover', async () => {
    const btn = status()
    fireEvent.pointerEnter(btn, { pointerType: 'mouse' })
    await screen.findByText(hint)
    fireEvent.pointerLeave(btn, { pointerType: 'mouse' })
    const name = screen.getByRole('button', { name: 'Google Pixel 8' })
    fireEvent.pointerEnter(name, { pointerType: 'mouse' })
    await waitFor(() => expect(screen.queryByText(hint)).not.toBeInTheDocument())
    await new Promise((done) => setTimeout(done, 20))
    expect(btn).not.toHaveFocus()
    expect(screen.getByRole('status', { name: 'Device details' })).toBeInTheDocument()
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

describe('DeviceList row', () => {
  it('shows a short ID and copies all of it', () => {
    const writeText = vi.fn()
    Object.assign(navigator, { clipboard: { writeText } })
    devices = [device({ _id: '6a081173e3544f0d897a9046', lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    const copy = within(row(/Pixel 8/)).getByRole('button', {
      name: 'Copy device ID 6a081173e3544f0d897a9046',
    })
    expect(copy).toHaveTextContent('6a0811…9046')
    fireEvent.click(copy)
    expect(writeText).toHaveBeenCalledWith('6a081173e3544f0d897a9046')
  })

  it('keeps Default out of the name and explains it on tap', async () => {
    devices = [device({ isDefault: true, lastHeartbeat: ago(5) })]
    render(<DeviceList />)

    expect(screen.getByRole('heading', { name: 'Google Pixel 8' })).toBeInTheDocument()
    fireEvent.click(within(row(/Pixel 8/)).getByRole('button', { name: 'Default' }))
    expect(
      await screen.findByText('Messages go out from this device when you do not choose one.')
    ).toBeInTheDocument()
  })
})

describe('DeviceList details', () => {
  const full: Partial<Device> = {
    _id: '6a081173e3544f0d897a9046',
    name: 'Office',
    lastHeartbeat: ago(4),
    batteryInfo: { percentage: 84, isCharging: true, lastUpdated: ago(4) },
    networkInfo: { networkType: 'wifi' },
    sentSMSCount: 12480,
    receivedSMSCount: 0,
    receiveSMSEnabled: false,
    appVersionCode: 27,
    appVersionName: '2.12.0',
    appPackage: 'app.textbee',
    installSource: 'play_store',
    apiKeySource: 'device-link',
    simInfo: { sims: [{ simSlotIndex: 0, carrierName: 'T-Mobile' }] },
  }
  const rowsOf = (dialog: HTMLElement) =>
    Object.fromEntries(
      within(dialog)
        .getAllByRole('term')
        .map((term) => [term.textContent, term.nextElementSibling?.textContent])
    )

  it.each(['Office', 'Details of Office'])('opens everything in words from "%s"', async (name) => {
    devices = [device(full)]
    render(<DeviceList />)
    expect(screen.queryByText(/84%/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name }))
    const details = await screen.findByRole('status', { name: 'Device details' })
    expect(within(details).getByText('Google Pixel 8')).toBeInTheDocument()
    expect(rowsOf(details)).toEqual({
      'Last seen': '4 minutes ago',
      Battery: '84%, charging, 4 minutes ago',
      Network: 'Wi-Fi',
      'SIM 1': 'T-Mobile',
      Sent: '12,480',
      Received: 'Off in the app',
      App: '2.12.0 (build 27)',
      Package: 'app.textbee',
      'Installed from': 'Google Play',
      'Connected with': 'Sign in with textbee',
      Registered: expect.stringMatching(/^1 month ago \(\w{3} \d+, \d{4}\)$/),
      'Device ID': '6a081173e3544f0d897a9046',
    })
  })

  it.each([
    [{ lastHeartbeat: ago(5), receiveSMSEnabled: true, receivedSMSCount: 1200 }, '1,200'],
    [{ lastHeartbeat: ago(5), receiveSMSEnabled: false, receivedSMSCount: 12 }, '12, now off in the app'],
    // Never reported the setting, so nobody knows that it is off
    [{ receiveSMSEnabled: false, receivedSMSCount: 340 }, '340'],
  ])('says what was received: %j', async (over, text) => {
    devices = [device(over)]
    render(<DeviceList />)
    fireEvent.click(screen.getByRole('button', { name: 'Google Pixel 8' }))
    const details = await screen.findByRole('status', { name: 'Device details' })
    expect(rowsOf(details).Received).toBe(text)
  })

  it('gives the exact time an offline device was last seen', async () => {
    devices = [device({ lastHeartbeat: ago(180) })]
    render(<DeviceList />)
    fireEvent.click(screen.getByRole('button', { name: 'Google Pixel 8' }))
    const details = await screen.findByRole('status', { name: 'Device details' })
    expect(rowsOf(details)['Last seen']).toMatch(/^3 hours ago \(\w{3} \d+, \d+:\d\d [AP]M\)$/)
  })

  it('stays open while the mouse is on the details', async () => {
    devices = [device({ lastHeartbeat: ago(5) })]
    render(<DeviceList />)
    const name = screen.getByRole('button', { name: 'Google Pixel 8' })
    const mouse = { pointerType: 'mouse' }
    fireEvent.pointerEnter(name, mouse)
    const details = await screen.findByRole('status', { name: 'Device details' })
    fireEvent.pointerLeave(name, mouse)
    fireEvent.pointerEnter(details, mouse)
    await new Promise((done) => setTimeout(done, 200))
    expect(details).toBeInTheDocument()
    fireEvent.pointerLeave(details, mouse)
    await waitFor(() => expect(details).not.toBeInTheDocument())
  })

  it('leaves out what a device or an older API does not report', async () => {
    devices = [device({})]
    render(<DeviceList />)
    fireEvent.click(screen.getByRole('button', { name: 'Google Pixel 8' }))
    expect(rowsOf(await screen.findByRole('status', { name: 'Device details' }))).toEqual({
      App: 'version unknown',
      Registered: expect.stringMatching(/^1 month ago \(\w{3} \d+, \d{4}\)$/),
      'Device ID': 'device_1',
    })
  })
})

describe('DeviceList battery', () => {
  const show = (percentage: number | undefined, over: Partial<Device> = {}, isCharging = false) => {
    devices = [
      device({ lastHeartbeat: ago(5), batteryInfo: { percentage, isCharging }, ...over }),
    ]
    render(<DeviceList />)
    return screen.queryByTestId('battery-fill')
  }

  it('fills the phone to the reported level, without a number', () => {
    expect(show(46)).toHaveStyle({ height: '46%' })
    expect(screen.queryByText(/46/)).not.toBeInTheDocument()
    expect(screen.queryByText('Battery low')).not.toBeInTheDocument()
  })

  it('warns below 20 percent', () => {
    expect(show(19)).toHaveClass('border-warning')
    expect(screen.getByText('Battery low')).toBeInTheDocument()
  })

  it.each([
    ['at 20 percent', 20, {}, false],
    ['while it charges', 5, {}, true],
    ['when the device is offline', 5, { lastHeartbeat: ago(300) }, false],
  ] as const)('gives no warning %s', (_name, percentage, over, isCharging) => {
    show(percentage, over, isCharging)
    expect(screen.queryByText('Battery low')).not.toBeInTheDocument()
  })

  it('greys the last level of an offline device', () => {
    expect(show(80, { lastHeartbeat: ago(300) })).toHaveClass('border-muted-foreground')
  })

  it.each([undefined, -1, 101])('stays empty for %s', (percentage) => {
    expect(show(percentage)).not.toBeInTheDocument()
  })

  it('stays empty for a disconnected device', () => {
    expect(show(80, { enabled: false, disconnectedAt: ago(60) })).not.toBeInTheDocument()
  })
})

describe('DeviceList app', () => {
  it.each([
    ['app.textbee', 'play_store', 'Google Play', 'Installed from Google Play'],
    ['com.vernu.sms', 'apk', 'APK file', 'Installed from an APK file'],
    ['com.vernu.sms', 'other_store', 'Another store', 'Installed from another store'],
    [
      'com.vernu.sms',
      'unknown',
      'Not reported',
      'This device does not report where the app was installed from.',
    ],
    [
      'com.vernu.sms',
      'a-later-value',
      'Not reported',
      'This device does not report where the app was installed from.',
    ],
  ])('shows %s from %s as icons and explains them on tap', async (appPackage, source, label, text) => {
    devices = [
      device({
        lastHeartbeat: ago(5),
        appVersionName: '2.12.0',
        appVersionCode: 27,
        appPackage,
        installSource: source as Device['installSource'],
      }),
    ]
    render(<DeviceList />)

    const r = row(/Pixel 8/)
    expect(within(r).queryByText(/Google Play|APK|store/)).not.toBeInTheDocument()
    const icon = within(r).getByRole('button', { name: `App ${appPackage}, ${label}` })
    expect(icon.querySelector('img')?.classList.contains('grayscale')).toBe(
      appPackage !== 'app.textbee'
    )
    fireEvent.click(icon)
    expect(await screen.findByText(text)).toBeInTheDocument()
    expect(screen.getByText('textbee 2.12.0 (build 27)')).toBeInTheDocument()
    expect(screen.getByText(appPackage)).toBeInTheDocument()
  })

  it('shows no icon with an older API', () => {
    devices = [device({ lastHeartbeat: ago(5) })]
    render(<DeviceList />)
    expect(screen.queryByRole('button', { name: /^App / })).not.toBeInTheDocument()
  })
})

describe('DeviceList SIM cards', () => {
  const tags = (over: Partial<Device>) => {
    devices = [device({ lastHeartbeat: ago(5), ...over })]
    render(<DeviceList />)
    const list = screen.queryByRole('list', { name: 'SIM cards' })
    return list ? within(list).getAllByRole('listitem').map((item) => item.textContent) : null
  }

  it('names the carrier of a single SIM without its slot', () => {
    expect(tags({ simInfo: { sims: [{ simSlotIndex: 0, carrierName: 'T-Mobile' }] } })).toEqual([
      'T-Mobile',
    ])
  })

  it('numbers two SIMs and adds the saved number', () => {
    expect(
      tags({
        simInfo: {
          sims: [
            { simSlotIndex: 1, carrierName: 'Vodafone' },
            { simSlotIndex: 0, carrierName: 'T-Mobile' },
          ],
        },
        simNumbers: [{ slotIndex: 0, phoneNumber: '+15555550123' }],
      })
    ).toEqual(['SIM 1T-Mobile+15555550123', 'SIM 2Vodafone'])
  })

  it('shows a saved number without a SIM report, and skips empty ones', () => {
    expect(
      tags({
        simNumbers: [
          { slotIndex: 1, phoneNumber: '+15555550177' },
          { slotIndex: 2, phoneNumber: '' },
        ],
      })
    ).toEqual(['SIM 2+15555550177'])
  })

  it.each([
    ['without any SIM', {}],
    ['while the device is offline', { lastHeartbeat: ago(300), simInfo: { sims: [{ simSlotIndex: 0, carrierName: 'T-Mobile' }] } }],
  ] as [string, Partial<Device>][])('shows no tags %s', (_name, over) => {
    expect(tags(over)).toBeNull()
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
    expect(within(r).queryByRole('button', { name: /^Offline/ })).not.toBeInTheDocument()
    expect(within(r).getByText(REVOKED_HELP)).toBeInTheDocument()

    openGenerateApiKey.mockClear()
    fireEvent.click(within(r).getByRole('button', { name: 'Create API key' }))
    expect(openGenerateApiKey).toHaveBeenCalledTimes(1)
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

  it('does not ask to turn on a device that the limit keeps off', () => {
    devices = [device({}), device({ _id: 'device_2', model: 'Pixel 9', enabled: false })]
    subscription = atLimit('active')
    render(<DeviceList />)
    expect(screen.queryByText(/^Turn on the gateway/)).not.toBeInTheDocument()
    expect(
      screen.getByText('You cannot turn on this device while your plan is at its device limit.')
    ).toBeInTheDocument()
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

  it('opens the alert time from the menu', async () => {
    devices = [
      device({ offlineAlertDefaultMinutes: 720, offlineAlertAfterMinutes: 60 }),
    ]
    render(<DeviceList />)
    await openMenu()

    fireEvent.click(screen.getByRole('menuitem', { name: /Alert time\s*1 hour/ }))

    expect(
      await screen.findByRole('dialog', { name: 'Offline alert time' })
    ).toBeInTheDocument()
  })

  it('has no alert time with alerts off, or from an API without it', async () => {
    devices = [
      device({ offlineAlertDefaultMinutes: 720, offlineAlertsEnabled: false }),
    ]
    const { unmount } = render(<DeviceList />)
    await openMenu()
    expect(screen.queryByText('Alert time')).not.toBeInTheDocument()
    unmount()

    devices = [device({})]
    render(<DeviceList />)
    await openMenu()
    expect(screen.queryByText('Alert time')).not.toBeInTheDocument()
  })
})

describe('DeviceList battery label', () => {
  const restricted = { powerInfo: { isIgnoringBatteryOptimizations: false } }
  const show = (over: Partial<Device>) => {
    devices = [device({ lastHeartbeat: ago(5), ...over })]
    render(<DeviceList />)
    return screen.queryByRole('button', { name: 'Battery restricted' })
  }

  it.each([
    ['samsung', 'Battery', /^Open Settings > Apps > textbee/],
    ['google', 'App battery usage', /^Open Settings > Apps > textbee/],
    ['Redmi', 'Open settings', /^Open the textbee app and go to/],
  ])('opens the steps for a %s phone', async (brand, tap, first) => {
    fireEvent.click(show({ ...restricted, brand })!)
    const popover = await screen.findByRole('dialog', { name: 'Battery usage' })
    expect(within(popover).getAllByRole('listitem')[0].textContent!.replace(/^1/, '')).toMatch(first)
    expect(within(popover).getByText(tap)).toBeInTheDocument()
    expect(within(popover).getByRole('link', { name: 'See the full guide' })).toBeInTheDocument()
  })

  it('moves the focus into the steps only when the keyboard opens them', async () => {
    const tag = show({ ...restricted, brand: 'samsung' })!
    fireEvent.click(tag, { detail: 0 })
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Battery usage' })).toHaveFocus())
    // The mouse passing over the steps does not take them away from the keyboard
    const steps = screen.getByRole('dialog', { name: 'Battery usage' })
    fireEvent.pointerLeave(steps, { pointerType: 'mouse' })
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(steps).toBeInTheDocument()
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    fireEvent.click(tag, { detail: 1 })
    expect(await screen.findByRole('dialog', { name: 'Battery usage' })).not.toHaveFocus()
  })

  it('adds the way to prevent it to the help of an offline device', () => {
    expect(show({ ...restricted, lastHeartbeat: ago(300) })).toBeInTheDocument()
    expect(
      screen.getByText(/bring it back\. To prevent this, set its battery usage to Unrestricted\.$/)
    ).toBeInTheDocument()
  })

  it.each([
    ['an unrestricted device', { powerInfo: { isIgnoringBatteryOptimizations: true } }],
    ['an older app build', {}],
    ['a disabled device', { ...restricted, enabled: false }],
    ['a revoked key', { ...restricted, apiKeyRevoked: true }],
    ['a device that cannot send', { ...restricted, deliveryMode: 'none' }],
  ] as [string, Partial<Device>][])('shows no label for %s', (_name, over) => {
    expect(show(over)).not.toBeInTheDocument()
  })
})
