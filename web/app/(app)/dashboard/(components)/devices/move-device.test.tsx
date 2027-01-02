import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forwardRef } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import DeviceList from './device-list'
import { canMove, moveSignInPath, newAppLinks } from './move-app-helpers'
import { pollText } from './no-push'
import type { Device } from '@/lib/api'

const MINUTE_MS = 60 * 1000
const ago = (minutes: number) => new Date(Date.now() - minutes * MINUTE_MS).toISOString()

let devices: Device[] = []
let signIn = { enabled: true }

vi.mock('@/lib/api', () => ({
  useDevices: () => ({ isPending: false, error: null, data: devices, refetch: vi.fn() }),
  useSubscription: () => ({ data: undefined }),
  useDeleteDevice: () => ({ mutate: vi.fn(), isPending: false }),
  useSetDefaultDevice: () => ({ mutate: vi.fn(), isPending: false }),
  useSetOfflineAlerts: () => ({ mutate: vi.fn(), isPending: false }),
  useUpdateSimNumbers: () => ({ mutate: vi.fn(), isPending: false, error: null }),
  useDeviceLinkSettings: () => ({ data: signIn }),
}))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))
vi.mock('./add-device-dialog', () => {
  const AddDeviceDialog = forwardRef(() => null)
  AddDeviceDialog.displayName = 'AddDeviceDialog'
  return { default: AddDeviceDialog }
})
vi.mock('../api-keys/generate-api-key', () => {
  const GenerateApiKey = forwardRef(() => null)
  GenerateApiKey.displayName = 'GenerateApiKey'
  return { default: GenerateApiKey }
})

const device = (over: Partial<Device>): Device =>
  ({
    _id: 'device_1',
    brand: 'Google',
    model: 'Pixel 8',
    name: 'Shop phone',
    enabled: true,
    lastHeartbeat: ago(5),
    createdAt: ago(60 * 24 * 30),
    ...over,
  }) as Device

const LISTING = 'https://example.com/listing'
const APK = 'https://example.com/app.apk'

describe('move to the new app', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_NEW_APP_LISTING_URL', LISTING)
    vi.stubEnv('NEXT_PUBLIC_NEW_APP_APK_URL', APK)
  })
  afterEach(() => {
    signIn = { enabled: true }
    vi.unstubAllEnvs()
  })

  it('needs both https install links', () => {
    expect(newAppLinks()).toEqual({ listingUrl: LISTING, apkUrl: APK })
    vi.stubEnv('NEXT_PUBLIC_NEW_APP_APK_URL', '')
    expect(newAppLinks()).toBeNull()
    expect(canMove(device({ appKind: 'old' }), true)).toBe(false)
    vi.stubEnv('NEXT_PUBLIC_NEW_APP_APK_URL', 'http://example.com/app.apk')
    expect(newAppLinks()).toBeNull()
  })

  it('moves only a device on the old app', () => {
    expect(canMove(device({ appKind: 'old' }), true)).toBe(true)
    expect(canMove(device({ appKind: 'old' }), false)).toBe(false)
    expect(canMove(device({ appKind: 'new' }), true)).toBe(false)
    expect(canMove(device({}), true)).toBe(false)
  })

  it('offers the move on the old app only; the app icon of the row says which app runs', () => {
    devices = [device({ appKind: 'new' }), device({ _id: 'device_2', name: 'Office', appKind: 'old' })]
    render(<DeviceList />)
    expect(screen.getAllByText('This device runs the old app.')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Move to the new app' })).toHaveLength(1)
  })

  it('shows nothing new without the server facts', () => {
    devices = [device({})]
    render(<DeviceList />)
    expect(screen.queryByText(/New app|Old app|new app|old app/)).not.toBeInTheDocument()
  })

  it('opens the 5 steps with the install links and the sign-in page for this device', () => {
    devices = [device({ appKind: 'old' })]
    render(<DeviceList />)
    expect(screen.getByText('This device runs the old app.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Move to the new app' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('1. Install the new textbee app')).toBeInTheDocument()
    expect(within(dialog).getByText('2. Open it and sign in')).toBeInTheDocument()
    expect(within(dialog).getByText(/3\. Pick .Shop phone./)).toBeInTheDocument()
    expect(within(dialog).getByText('4. Set up the new app')).toBeInTheDocument()
    expect(within(dialog).getByText('5. Remove the old app')).toBeInTheDocument()
    expect(within(dialog).getByText(/first turn off Receive SMS in the old app/)).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: /Open the app link/ })).toHaveAttribute('href', LISTING)
    expect(within(dialog).getByRole('link', { name: /download the APK/ })).toHaveAttribute('href', APK)
    expect(
      within(dialog).getByRole('link', { name: 'Open the sign-in page' }),
    ).toHaveAttribute('href', moveSignInPath('device_1'))
    expect(moveSignInPath('device_1')).toBe('/link-device?device=device_1')
  })

  it('offers only the APK to a device without push', () => {
    devices = [device({ appKind: 'old', moveNeedsApk: true })]
    render(<DeviceList />)
    fireEvent.click(screen.getByRole('button', { name: 'Move to the new app' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('link', { name: /Open the app link/ })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Download the APK' })).toHaveAttribute('href', APK)
    expect(within(dialog).getByText(/Keep the textbee notification on/)).toBeInTheDocument()
  })

  it('tells a slow device on the old app to move, where the move is offered', () => {
    const slow = device({
      appKind: 'old',
      moveNeedsApk: true,
      deliveryMode: 'poll',
      appVersionCode: 23,
      latestAppVersionCode: 27,
    })
    expect(pollText(slow, true)).toBe(
      'Messages from this device can take 30 minutes or more to send. To send faster, move this device to the new textbee app and keep its notification on.',
    )
    const noAdvice = 'Messages from this device can take 30 minutes or more to send.'
    expect(pollText(slow, false)).toBe(noAdvice)
    vi.stubEnv('NEXT_PUBLIC_NEW_APP_APK_URL', '')
    expect(pollText(slow, true)).toBe(noAdvice)
  })

  it.each([
    ['the listing link', () => vi.stubEnv('NEXT_PUBLIC_NEW_APP_LISTING_URL', '')],
    ['the APK link', () => vi.stubEnv('NEXT_PUBLIC_NEW_APP_APK_URL', '')],
    ['phone sign-in', () => void (signIn = { enabled: false })],
  ])('shows nothing about the apps without %s', async (_name, turnOff) => {
    turnOff()
    devices = [
      device({ appKind: 'old' }),
      device({ _id: 'device_2', name: 'Second', appKind: 'new', oldAppRunning: true }),
      device({ _id: 'device_3', name: 'Third', appKind: 'new', oldAppRunning: true, newAppNotRunning: true }),
      device({ _id: 'device_4', name: 'Fourth', appKind: 'old', samePhoneAs: ['device_2'] }),
    ]
    render(<DeviceList />)
    expect(screen.getByText('Shop phone')).toBeInTheDocument()
    expect(screen.queryByText(/new app|old app|new textbee app|same phone/i)).not.toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Device actions' })[0])
    expect(await screen.findByRole('menuitem', { name: 'SIM numbers' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Move to the new app' })).not.toBeInTheDocument()
  })

  it('offers no update to a device on the old app', () => {
    const outdated = { appVersionInfo: { versionCode: 1, versionName: '1.0.0' } }
    devices = [device({ ...outdated, appKind: 'old' })]
    const { unmount } = render(<DeviceList />)
    expect(screen.queryByText(/Update available/)).not.toBeInTheDocument()
    unmount()
    devices = [device({ ...outdated, appKind: 'new' })]
    render(<DeviceList />)
    expect(screen.getByText(/Update available/)).toBeInTheDocument()
  })

  it('keeps the move out of the way of a device that must connect first', () => {
    const old = { appKind: 'old' } as const
    devices = [device({ ...old, apiKeyRevoked: true }), device({ ...old, _id: 'device_2', enabled: false })]
    render(<DeviceList />)
    expect(screen.queryByText('This device runs the old app.')).not.toBeInTheDocument()
  })

  it('says the old app is still running after the move', () => {
    devices = [device({ appKind: 'new', oldAppRunning: true })]
    render(<DeviceList />)
    expect(
      screen.getByText(
        'The old app is still running. It gets no new messages to send. Wait until it has sent its last ones. If you receive SMS, turn on Receive SMS in the new app first. Then go to Settings > Apps on the phone and remove the old app. It is the one named textbee.dev.',
      ),
    ).toBeInTheDocument()
  })

  it('says the new app is not running when only the old app reports in', () => {
    devices = [device({ appKind: 'new', oldAppRunning: true, newAppNotRunning: true })]
    render(<DeviceList />)
    expect(
      screen.getByText(
        'The new textbee app is not running on this phone. Open it, or install it again and sign in.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/The old app is still running/)).not.toBeInTheDocument()
  })

  it('says how to keep the device ID when the new app became a second device', () => {
    devices = [
      device({ appKind: 'old', samePhoneAs: ['device_2'] }),
      device({ _id: 'device_2', name: 'Second', appKind: 'new', samePhoneAs: ['device_1'] }),
    ]
    render(<DeviceList />)
    expect(
      screen.getByText(
        /^This looks like the same phone as Second .*To keep this device ID, .*tap Disconnect Device\. Then sign in again and choose Shop phone .*, not a new device\.$/,
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/^This looks like the same phone as Shop phone .*To keep the device ID of Shop phone /),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Delete the device/)).not.toBeInTheDocument()
    // One advice per row
    expect(screen.queryByText('This device runs the old app.')).not.toBeInTheDocument()
  })
})
