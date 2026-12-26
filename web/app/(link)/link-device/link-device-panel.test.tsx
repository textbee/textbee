import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { API_BASE_URL } from '@/test/fixtures'
import {
  act,
  fireEvent,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
  within,
} from '@/test/render'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import type { DeviceLinkActiveDevice, DeviceLinkLookup } from '@/lib/api/types'
import { AxiosError } from 'axios'
import httpBrowserClient from '@/lib/httpBrowserClient'
import LinkDevicePanel from './link-device-panel'
import {
  TEXT,
  disconnectedText,
} from './shared'

const signOutMock = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-toast', () => ({ toast, useToast: () => ({ toast, toasts: [] }) }))
vi.mock('next-auth/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next-auth/react')>()
  return {
    ...actual,
    signOut: signOutMock,
    getSession: async () => ({ user: { accessToken: 'test-access-token' } }),
  }
})

const loadPage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/device-link', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/device-link')>()),
  loadPage,
}))

// Tests press faster than a person; the test of the rule sets the real gap
const pressGap = vi.hoisted(() => ({ ms: 0 }))
vi.mock('./shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./shared')>()),
  get PRESS_GAP_MS() {
    return pressGap.ms
  },
}))

const STORE_KEY = 'textbee.linkDevice.typedCode'

// An element whose whole text is this, also when a name inside it sits in a <bdi>
const textOf = (tag: string) => (text: string) => (_: string, element: Element | null) =>
  element?.tagName === tag && element.textContent === text
const divText = textOf('DIV')
const paragraphText = textOf('P')
const DEVICE_ID = '665f1c2ab3d4e5f6a7b8c9d0'
const OTHER_ID = '664a1c2ab3d4e5f6a7b8c9d1'

function lookupData(over: Partial<DeviceLinkLookup> = {}): DeviceLinkLookup {
  return {
    mode: 'choose',
    status: 'pending',
    phone: { name: 'Google Pixel 8', brand: 'Google', model: 'Pixel 8' },
    requestedFrom: 'Canada (approximate)',
    browserFrom: 'Canada (approximate)',
    sameNetwork: true,
    strongSameNetwork: true,
    mustTypeCode: false,
    accountEmail: 'jane@example.com',
    emailVerified: true,
    expiresAt: new Date(Date.now() + 9 * 60 * 1000).toISOString(),
    defaultName: 'Google Pixel 8',
    deviceLimit: { limit: 2, active: 1, reached: false },
    suggested: DEVICE_ID,
    message: null,
    options: [
      {
        type: 'reconnect',
        deviceId: DEVICE_ID,
        name: 'Pixel 8',
        brand: 'Google',
        model: 'Pixel 8',
        lastSeenAt: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        enabled: true,
        match: 'same-phone',
        warning: null,
        allowed: true,
        group: 'main',
      },
      { type: 'new', allowed: true, warning: null, group: 'main' },
      {
        type: 'reconnect',
        deviceId: OTHER_ID,
        name: 'Shop phone',
        brand: 'samsung',
        model: 'SM-A346E',
        lastSeenAt: null,
        enabled: true,
        match: 'other',
        warning: {
          code: 'W2',
          text: 'This device is in use on another phone. That phone stops sending and receiving SMS if you continue.',
        },
        allowed: true,
        group: 'replace',
      },
    ],
    ...over,
  }
}

type Calls = {
  lookups: string[]
  lookupUrls: string[]
  approvals: unknown[]
  denials: string[]
}

function mockApi({
  lookup = () => HttpResponse.json({ data: lookupData() }),
  approve = () => HttpResponse.json({ data: { status: 'approved' } }),
  deny = () => HttpResponse.json({ data: { status: 'denied' } }),
}: {
  lookup?: () => Response | Promise<Response>
  approve?: () => Response | Promise<Response>
  deny?: () => Response | Promise<Response>
} = {}): Calls {
  const calls: Calls = { lookups: [], lookupUrls: [], approvals: [], denials: [] }
  server.use(
    http.get(`${API_BASE_URL}/auth/device-links/:code`, ({ params, request }) => {
      calls.lookups.push(String(params.code))
      calls.lookupUrls.push(request.url)
      return lookup()
    }),
    http.post(
      `${API_BASE_URL}/auth/device-links/:code/approve`,
      async ({ request }) => {
        calls.approvals.push(await request.json())
        return approve()
      }
    ),
    http.post(`${API_BASE_URL}/auth/device-links/:code/deny`, ({ params }) => {
      calls.denials.push(String(params.code))
      return deny()
    })
  )
  return calls
}

// The account link, then the confirm button of its dialog
async function switchAndConfirm() {
  await userEvent.click(
    await screen.findByRole('button', { name: 'Not you?' })
  )
  await userEvent.click(
    await screen.findByRole('button', { name: 'Log out and switch' })
  )
}

const openOptions = async () =>
  userEvent.click(await screen.findByRole('button', { name: TEXT.options }))

function renderPanel(addressCode?: string) {
  return renderWithProviders(
    <LinkDevicePanel
      addressCode={addressCode}
      sessionEmail='session@example.com'
    />
  )
}

beforeEach(() => {
  window.sessionStorage.clear()
  signOutMock.mockReset()
  loadPage.mockReset()
})

afterEach(() => {
  pressGap.ms = 0
  vi.useRealTimers()
})

describe('link page without a code', () => {
  it('asks for the code and checks it before any request', async () => {
    const calls = mockApi()
    renderPanel()

    const field = await screen.findByLabelText('Enter the code shown in the app')
    await userEvent.type(field, 'abc')
    const button = screen.getByRole('button', { name: 'Continue' })
    expect(button).toBeDisabled()
    // Enter on a code that is not complete explains, and sends nothing
    await userEvent.type(field, '{Enter}')

    expect(
      screen.getByText('Check the code. It has 8 letters and numbers.')
    ).toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(calls.lookups).toEqual([])
  })

  it('treats a code typed on the page as typed and sends it with the approval', async () => {
    const calls = mockApi()
    renderPanel()

    await userEvent.type(
      await screen.findByLabelText('Enter the code shown in the app'),
      'k7qx2m9p'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', {
      name: 'Welcome back, Pixel 8',
    })
    expect(calls.lookups).toEqual(['K7QX2M9P'])

    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, typedCode: 'K7QX2M9P' },
    ])
    expect(screen.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute(
      'href',
      '/dashboard'
    )
  })
})

describe('link page with a code in the address', () => {
  it('names the device of this phone, the code and the account, and asks one thing', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')

    expect(
      await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    ).toBeInTheDocument()
    expect(screen.getByText(TEXT.sameDevice)).toBeInTheDocument()
    expect(screen.getByText('K7QX-2M9P')).toBeInTheDocument()
    expect(screen.getByText(/^Signed in as/)).toHaveTextContent('jane@example.com')
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
    expect(screen.getByRole('button', { name: TEXT.addNew })).toBeEnabled()
    // No list, no place and no clock while nothing about them needs a look
    expect(screen.queryByRole('radio')).toBeNull()
    expect(screen.queryByText(/Canada/)).toBeNull()
    expect(screen.queryByRole('timer')).toBeNull()
  })

  it('approves a reconnect without a typed code', async () => {
    const calls = mockApi()
    renderPanel('K7QX-2M9P')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Reconnect' })
    )
    expect(await screen.findByText(TEXT.done)).toBeInTheDocument()
    expect(calls.approvals).toEqual([{ action: 'reconnect', deviceId: DEVICE_ID }])
  })

  it('sends the name for a new device', async () => {
    const calls = mockApi()
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('button', { name: TEXT.addNew }))
    expect(screen.getByRole('heading', { name: 'Connect Google Pixel 8?' })).toHaveFocus()
    await openOptions()
    const name = screen.getByLabelText('Name')
    expect(name).toHaveValue('Google Pixel 8')
    await userEvent.clear(name)
    await userEvent.type(name, 'Shop phone')
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))

    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'new', name: 'Shop phone' }])
  })

  it('keeps replacing another device in the options, not recommended, with its risk', async () => {
    const calls = mockApi({
      lookup: () => HttpResponse.json({ data: lookupData({ suggested: 'new' }) }),
    })
    renderPanel('K7QX-2M9P')

    await screen.findByRole('heading', { name: 'Connect Google Pixel 8?' })
    expect(screen.queryByRole('button', { name: /^Replace/ })).toBeNull()
    await openOptions()
    await userEvent.click(screen.getByRole('button', { name: /^Replace another device/ }))
    expect(screen.getByRole('heading', { name: TEXT.replaceTitle })).toBeInTheDocument()
    expect(screen.getByText(TEXT.replaceEffect)).toHaveTextContent(/^Not recommended\./)
    // Nothing is chosen for the user
    const replace = screen.getByRole('button', { name: 'Replace' })
    expect(replace).toBeDisabled()
    const shop = screen.getByRole('radio', { name: /Shop phone/ })
    await userEvent.click(shop)
    expect(shop).toHaveAccessibleDescription(/stops sending and receiving SMS/)
    await userEvent.click(screen.getByRole('button', { name: 'Replace Shop phone' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'reconnect', deviceId: OTHER_ID }])
  })

  it('warns on the replace list also for a device the server only reminds about', async () => {
    const data = lookupData({ suggested: 'new' })
    data.options = data.options.map((option) =>
      option.type === 'reconnect' && option.deviceId === OTHER_ID
        ? { ...option, warning: { code: 'W1', text: 'Choose this only if it is the same phone.' } }
        : option
    )
    mockApi({ lookup: () => HttpResponse.json({ data }) })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: 'Connect Google Pixel 8?' })
    await openOptions()
    await userEvent.click(screen.getByRole('button', { name: /^Replace another device/ }))
    await userEvent.click(screen.getByRole('radio', { name: /Shop phone/ }))
    expect(screen.getByRole('radio', { name: /Shop phone/ })).toHaveAccessibleDescription(
      TEXT.replaceWarning
    )
    expect(screen.queryByText(/same phone/)).toBeNull()
  })

  it('goes back one screen at a time', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(screen.queryByRole('button', { name: TEXT.back })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: TEXT.addNew }))
    await openOptions()
    await userEvent.click(screen.getByRole('button', { name: /^Replace another device/ }))
    await userEvent.click(screen.getByRole('button', { name: TEXT.back }))
    expect(screen.getByRole('heading', { name: 'Connect Google Pixel 8?' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: TEXT.back }))
    expect(screen.getByRole('heading', { name: 'Welcome back, Pixel 8' })).toHaveFocus()
  })

  describe('when the plan has no room for the phone', () => {
    const limitText =
      'Your plan allows 1 active device, and it is in use. Turn that device off or upgrade your plan, then add this phone as a new device.'
    const PRO = { plan: 'pro', name: 'Pro', deviceLimit: 5 }
    const SCALE = { plan: 'scale', name: 'Scale', deviceLimit: 15 }
    const idOf = (n: number) => `665f1c2ab3d4e5f6a7b8c9e${n}`
    const active = (
      n: number,
      seenHoursAgo: number | null,
      over: Partial<DeviceLinkActiveDevice> = {}
    ): DeviceLinkActiveDevice => ({
      deviceId: idOf(n),
      name: `Phone ${n}`,
      brand: 'samsung',
      model: 'SM-A346E',
      lastSeenAt:
        seenHoursAgo === null
          ? null
          : new Date(Date.now() - seenHoursAgo * 60 * 60 * 1000).toISOString(),
      isDefault: false,
      hasOwnWebhook: false,
      ...over,
    })
    const closedNew = {
      type: 'new' as const,
      allowed: false,
      warning: { code: 'M2', text: limitText },
      group: 'main' as const,
    }
    const fullData = (
      devices: DeviceLinkActiveDevice[] | undefined,
      {
        limit = devices?.length ?? 1,
        upgrade = null,
        ...over
      }: { limit?: number; upgrade?: unknown } & Partial<DeviceLinkLookup> = {}
    ) =>
      lookupData({
        suggested: 'new',
        deviceLimit: {
          limit,
          active: devices?.length ?? limit,
          reached: true,
          upgrade,
        } as never,
        activeDevices: devices,
        options: [closedNew],
        ...over,
      })
    const full = (...args: Parameters<typeof fullData>) =>
      HttpResponse.json({ data: fullData(...args) })
    const room = () =>
      HttpResponse.json({
        data: lookupData({
          suggested: 'new',
          deviceLimit: { limit: 5, active: 1, reached: false, upgrade: null },
          activeDevices: [],
          options: [{ type: 'new', allowed: true, warning: null, group: 'main' }],
        }),
      })
    const one = [active(1, 1)]
    const five = [active(1, 1), active(2, 400), active(3, null), active(4, 2), active(5, 90)]
    const names = (role: 'radio' | 'checkbox') =>
      within(screen.getByRole('group', { name: TEXT.activeList }))
        .getAllByRole(role)
        .map((input) => input.closest('label')?.querySelector('bdi')?.textContent)

    // The page listens from just after it shows, so this repeats until it reads
    const comeBack = (reads: () => number) =>
      waitFor(() => {
        window.dispatchEvent(new Event('focus'))
        expect(reads()).toBeGreaterThanOrEqual(2)
      })

    it('one device: says why, upgrade first, turning it off below', async () => {
      const calls = mockApi({ lookup: () => full(one, { upgrade: PRO }) })
      renderPanel('K7QX-2M9P')
      expect(
        await screen.findByRole('heading', { name: 'Your plan covers 1 active device' })
      ).toBeInTheDocument()
      expect(
        screen.getByText(divText('Phone 1 is your active device. Upgrade to keep both, or turn it off.'))
      ).toBeInTheDocument()
      const upgrade = screen.getByRole('link', { name: 'Upgrade to Pro for up to 5 devices' })
      expect(upgrade).toHaveAttribute('target', '_blank')
      expect(upgrade).toHaveAttribute(
        'href',
        expect.stringMatching(
          /^\/checkout\/pro\?billingInterval=(yearly|monthly)&from=app_device_limit$/
        )
      )
      expect(upgrade).toHaveClass('bg-primary')
      const turnOff = screen.getByRole('button', { name: 'Turn off Phone 1 and connect' })
      expect(turnOff).not.toHaveClass('bg-primary')
      // What it costs is on screen before the press, and read with the button
      expect(turnOff).toHaveAccessibleDescription(
        'Phone 1 stops sending and receiving SMS. Its waiting and scheduled messages fail. If your code uses its device ID, change it to the new one.'
      )
      await userEvent.click(turnOff)
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toEqual([
        { action: 'new', name: 'Google Pixel 8', turnOff: [idOf(1)] },
      ])
    })

    it.each([
      ['none', null],
      ['an unknown plan', { plan: 'gold', name: 'Gold', deviceLimit: 9 }],
    ])('shows no upgrade link when the server offers %s', async (_, upgrade) => {
      mockApi({ lookup: () => full(one, { upgrade }) })
      renderPanel('K7QX-2M9P')
      const turnOff = await screen.findByRole('button', { name: 'Turn off Phone 1 and connect' })
      expect(turnOff).toHaveClass('bg-primary')
      expect(screen.queryByText(/upgrade/i)).toBeNull()
    })

    it('several devices: the longest unused first and chosen, the rest on request', async () => {
      const calls = mockApi({ lookup: () => full(five, { upgrade: SCALE }) })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'All 5 active devices are in use' })
      expect(names('radio')).toEqual(['Phone 2', 'Phone 5', 'Phone 4'])
      expect(screen.getByRole('radio', { name: /Phone 2/ })).toBeChecked()
      await userEvent.click(screen.getByRole('button', { name: 'Show all 5 devices' }))
      // One that never reported may still send all day, so it comes last
      expect(names('radio')).toEqual(['Phone 2', 'Phone 5', 'Phone 4', 'Phone 1', 'Phone 3'])
      expect(screen.getByRole('radio', { name: /Phone 3/ }).closest('label')).toHaveTextContent(
        TEXT.noActivity
      )
      expect(
        screen.getByRole('link', { name: 'Upgrade to Scale for up to 15 devices' })
      ).not.toHaveClass('bg-primary')
      await userEvent.click(screen.getByRole('radio', { name: /Phone 5/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Turn off Phone 5 and connect' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toEqual([
        { action: 'new', name: 'Google Pixel 8', turnOff: [idOf(5)] },
      ])
    })

    it('never chooses the default device or one that never reported', async () => {
      mockApi({ lookup: () => full([active(1, 900, { isDefault: true }), active(2, null)]) })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'All 2 active devices are in use' })
      for (const radio of screen.getAllByRole('radio')) expect(radio).not.toBeChecked()
      expect(screen.getByRole('button', { name: 'Turn off a device and connect' })).toBeDisabled()
    })

    it('above the limit: nothing chosen, and only the exact number goes', async () => {
      const calls = mockApi({
        lookup: () =>
          full([active(1, 1), active(2, 400), active(3, 9)], { limit: 2, upgrade: PRO }),
      })
      renderPanel('K7QX-2M9P')
      expect(
        await screen.findByRole('heading', {
          name: 'Your plan covers 2 active devices. 3 are on.',
        })
      ).toBeInTheDocument()
      expect(screen.getByText('Choose 2 to turn off, or upgrade.')).toBeInTheDocument()
      expect(names('checkbox')).toEqual(['Phone 2', 'Phone 3', 'Phone 1'])
      const button = screen.getByRole('button', { name: 'Turn off 2 devices and connect' })
      expect(button).toBeDisabled()
      await userEvent.click(screen.getByRole('checkbox', { name: /Phone 2/ }))
      expect(button).toBeDisabled()
      await userEvent.click(screen.getByRole('checkbox', { name: /Phone 3/ }))
      expect(button).toBeEnabled()
      await userEvent.click(screen.getByRole('checkbox', { name: /Phone 1/ }))
      expect(button).toBeDisabled()
      await userEvent.click(screen.getByRole('checkbox', { name: /Phone 1/ }))
      await userEvent.click(button)
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toEqual([
        { action: 'new', name: 'Google Pixel 8', turnOff: [idOf(2), idOf(3)] },
      ])
    })

    it('the default device leaves: the new one takes over unless the user says no', async () => {
      const devices = [active(1, 900, { isDefault: true }), active(2, 5)]
      const calls = mockApi({
        lookup: () => full(devices, { defaultChoice: { currentDefaultName: 'Phone 1' } }),
      })
      renderPanel('K7QX-2M9P')
      const BOX = TEXT.makeDefault
      await screen.findByRole('heading', { name: 'All 2 active devices are in use' })
      expect(screen.queryByRole('checkbox', { name: BOX })).toBeNull()
      await userEvent.click(screen.getByRole('radio', { name: /Phone 1/ }))
      const box = screen.getByRole('checkbox', { name: BOX })
      expect(box).toBeChecked()
      expect(box).toHaveAccessibleDescription('Phone 1 is your default device now.')
      await openOptions()
      expect(screen.getAllByRole('checkbox', { name: BOX })).toHaveLength(1)
      await userEvent.click(screen.getByRole('button', { name: 'Turn off Phone 1 and connect' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals[0]).toMatchObject({ turnOff: [idOf(1)], makeDefault: true })
    })

    it('the default device leaves and the user says no: the new one does not take over', async () => {
      const devices = [active(1, 900, { isDefault: true }), active(2, 5)]
      const calls = mockApi({ lookup: () => full(devices) })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('radio', { name: /Phone 1/ }))
      await userEvent.click(screen.getByRole('checkbox', { name: TEXT.makeDefault }))
      await userEvent.click(screen.getByRole('button', { name: 'Turn off Phone 1 and connect' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toEqual([
        { action: 'new', name: 'Google Pixel 8', turnOff: [idOf(1)] },
      ])
    })

    it('names the phone beside its code when the title does not', async () => {
      mockApi({ lookup: () => full(one) })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'Your plan covers 1 active device' })
      expect(screen.getByText('K7QX-2M9P').closest('p')).toHaveTextContent(
        'Your Google Pixel 8 should show K7QX-2M9P'
      )
    })

    it('says what "Check again" found when nothing on the screen changes', async () => {
      let lookups = 0
      const text = 'Too many checks. Try again later.'
      mockApi({
        lookup: () =>
          ++lookups <= 2 ? full(one) : HttpResponse.json({ error: text }, { status: 429 }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: TEXT.checkAgain }))
      expect(await screen.findByText(TEXT.noChange)).toHaveAttribute('role', 'status')
      await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
      expect(await screen.findByText(text)).toHaveAttribute('role', 'status')
    })

    it('the only device is the default: the new one takes over, with no question', async () => {
      const calls = mockApi({ lookup: () => full([active(1, 1, { isDefault: true })]) })
      renderPanel('K7QX-2M9P')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Turn off Phone 1 and connect' })
      )
      await screen.findByText(TEXT.done)
      expect(calls.approvals[0]).toMatchObject({ turnOff: [idOf(1)], makeDefault: true })
    })

    it('says when a webhook listens only to the device that goes', async () => {
      mockApi({ lookup: () => full([active(1, 1, { hasOwnWebhook: true })]) })
      renderPanel('K7QX-2M9P')
      expect(
        await screen.findByRole('button', { name: 'Turn off Phone 1 and connect' })
      ).toHaveAccessibleDescription(
        /A webhook uses Phone 1\. Change it in your webhook settings\.$/
      )
    })

    it('Enter in the name field turns nothing off', async () => {
      const calls = mockApi({ lookup: () => full(one) })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'Your plan covers 1 active device' })
      await openOptions()
      await userEvent.type(screen.getByLabelText('Name'), ' 2{Enter}')
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(calls.approvals).toEqual([])
      expect(screen.getByLabelText('Name')).toHaveValue('Google Pixel 8 2')
    })

    it('waits for the typed code before anything is turned off, upgrade does not', async () => {
      mockApi({ lookup: () => full(one, { upgrade: PRO, mustTypeCode: true }) })
      renderPanel('K7QX-2M9P')
      const turnOff = await screen.findByRole('button', { name: 'Turn off Phone 1 and connect' })
      expect(turnOff).toBeDisabled()
      expect(screen.getByRole('link', { name: /Upgrade to Pro/ })).toBeInTheDocument()
      await userEvent.type(screen.getByLabelText(TEXT.codeLabel), 'k7qx2m9p')
      expect(turnOff).toBeEnabled()
    })

    it('an older server without the list: its text and a way to Devices', async () => {
      mockApi({ lookup: () => full(undefined, { upgrade: PRO }) })
      renderPanel('K7QX-2M9P')
      expect(await screen.findByText(limitText)).toBeInTheDocument()
      const link = screen.getByRole('link', { name: TEXT.openDevices })
      expect(link).toHaveAttribute('href', '/dashboard')
      expect(link).toHaveAttribute('target', '_blank')
      expect(screen.queryByRole('button', { name: /Turn off/ })).toBeNull()
    })

    it('reads the choices again on return and offers Connect once there is room', async () => {
      let lookups = 0
      const calls = mockApi({ lookup: () => (++lookups === 1 ? full(one) : room()) })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'Your plan covers 1 active device' })
      await comeBack(() => lookups)
      await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toEqual([{ action: 'new', name: 'Google Pixel 8' }])
    })

    it('shows the ways out when the plan filled up after the page opened', async () => {
      let lookups = 0
      mockApi({
        lookup: () => (++lookups === 1 ? room() : full(one, { upgrade: PRO })),
        approve: () =>
          HttpResponse.json({ error: limitText, code: 'DEVICE_LIMIT' }, { status: 409 }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
      expect(await screen.findByRole('link', { name: /Upgrade to Pro/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Turn off Phone 1/ })).toBeInTheDocument()
      // The screen says it now, so not as an error as well
      expect(screen.queryByText(limitText)).toBeNull()
    })

    it('keeps the refusal on screen until a later read finds room', async () => {
      mockApi({
        lookup: () => room(),
        approve: () =>
          HttpResponse.json({ error: limitText, code: 'DEVICE_LIMIT' }, { status: 409 }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
      expect(await screen.findByText(limitText)).toBeInTheDocument()
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(screen.getByText(limitText)).toBeInTheDocument()
    })

    it('a chosen device that is gone: the fresh list, and nothing chosen that is not there', async () => {
      let lookups = 0
      const text = 'This choice is not available. Reload the page.'
      mockApi({
        lookup: () =>
          ++lookups === 1
            ? full([active(1, 1), active(2, 400)])
            : full([active(1, 1), active(4, 30)]),
        approve: () => HttpResponse.json({ error: text }, { status: 400 }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('radio', { name: /Phone 2/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Turn off Phone 2 and connect' }))
      expect(await screen.findByRole('radio', { name: /Phone 4/ })).not.toBeChecked()
      expect(screen.queryByRole('radio', { name: /Phone 2/ })).toBeNull()
      // Why the press did nothing stays on screen
      expect(screen.getByRole('alert')).toHaveTextContent(TEXT.listChanged)
      expect(screen.getByRole('button', { name: 'Turn off a device and connect' })).toBeDisabled()
    })

    it('the only device is another one now: that one can go, with its name on the button', async () => {
      let lookups = 0
      mockApi({ lookup: () => (++lookups === 1 ? full(one) : full([active(2, 1)])) })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('button', { name: 'Turn off Phone 1 and connect' })
      await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
      expect(
        await screen.findByRole('button', { name: 'Turn off Phone 2 and connect' })
      ).toBeEnabled()
    })

    it('full, then free, then full again: the device that is on now can go', async () => {
      let lookups = 0
      mockApi({
        lookup: () =>
          ++lookups === 1 ? full(one) : lookups === 2 ? room() : full([active(2, 1)]),
        approve: () =>
          HttpResponse.json({ error: limitText, code: 'DEVICE_LIMIT' }, { status: 409 }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: TEXT.checkAgain }))
      await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
      expect(
        await screen.findByRole('button', { name: 'Turn off Phone 2 and connect' })
      ).toBeEnabled()
    })

    it('a plan that changed is a change, also with the same devices', async () => {
      let lookups = 0
      const devices = [active(1, 1), active(2, 5), active(3, 9)]
      mockApi({ lookup: () => full(devices, { limit: ++lookups === 1 ? 1 : 3 }) })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: TEXT.checkAgain }))
      await screen.findByRole('heading', { name: 'All 3 active devices are in use' })
      expect(screen.queryByText(TEXT.noChange)).toBeNull()
    })

    it('ignores a fresh list while an approval runs, so "Try again" still sends', async () => {
      let lookups = 0
      let releaseRead = () => {}
      let releaseApprove = () => {}
      const read = new Promise<void>((resolve) => (releaseRead = resolve))
      const answer = new Promise<void>((resolve) => (releaseApprove = resolve))
      let approvals = 0
      const calls = mockApi({
        lookup: async () => {
          if (++lookups === 1) return full(one)
          await read
          return full([active(1, 1), active(2, 5)])
        },
        approve: async () => {
          if (++approvals > 1) return HttpResponse.json({ data: { status: 'approved' } })
          await answer
          return HttpResponse.error()
        },
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: TEXT.checkAgain }))
      await userEvent.click(screen.getByRole('button', { name: 'Turn off Phone 1 and connect' }))
      releaseRead()
      await new Promise((resolve) => setTimeout(resolve, 50))
      releaseApprove()
      await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toHaveLength(2)
      expect(calls.approvals[1]).toEqual(calls.approvals[0])
    })

    it.each([
      ['denied', TEXT.cancelled],
      ['approved', TEXT.already],
    ])('shows that the request ended in another tab: %s', async (status, text) => {
      let lookups = 0
      mockApi({
        lookup: () =>
          ++lookups === 1
            ? full(one)
            : HttpResponse.json({ data: lookupData({ status: status as never }) }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: TEXT.checkAgain }))
      expect(await screen.findByText(text)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: TEXT.checkAgain })).toBeNull()
    })

    it('offers no "Try again" after the default device changed', async () => {
      let lookups = 0
      mockApi({
        lookup: () =>
          full([
            active(1, 900, { isDefault: ++lookups > 1 }),
            active(2, 5, { isDefault: lookups === 1 }),
          ]),
        approve: () => HttpResponse.error(),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(
        await screen.findByRole('button', { name: 'Turn off Phone 1 and connect' })
      )
      await screen.findByRole('button', { name: 'Try again' })
      await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
      )
    })

    it('never chooses another device after a fresh list, and keeps what the user chose', async () => {
      let lookups = 0
      mockApi({
        lookup: () =>
          ++lookups === 1
            ? full([active(1, 1), active(2, 400), active(3, 9)], { limit: 2 })
            : lookups === 2
              ? full([active(1, 1), active(2, 400)], { limit: 2 })
              : full([active(1, 1), active(4, 400)], { limit: 2 }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('checkbox', { name: /Phone 2/ }))
      await userEvent.click(screen.getByRole('checkbox', { name: /Phone 3/ }))
      await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
      expect(await screen.findByRole('radio', { name: /Phone 2/ })).toBeChecked()
      // Another number to turn off is another question, read from its title
      expect(
        screen.getByRole('heading', { name: 'All 2 active devices are in use' })
      ).toHaveFocus()
      await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
      expect(await screen.findByRole('radio', { name: /Phone 4/ })).not.toBeChecked()
      expect(screen.getByRole('button', { name: 'Turn off a device and connect' })).toBeDisabled()
    })

    it('takes the second press of a double press for nothing', async () => {
      pressGap.ms = 60_000
      const mine = { ...lookupData().options[0], name: 'Mine' } as never
      const calls = mockApi({
        lookup: () => full(one, { suggested: DEVICE_ID, options: [closedNew, mine] }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('button', { name: TEXT.addNew }))
      await userEvent.click(screen.getByRole('button', { name: 'Turn off Phone 1 and connect' }))
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(calls.approvals).toEqual([])
    })

    it('a tick for the default device that is no longer asked about is not sent', async () => {
      const devices = [active(1, 900, { isDefault: true }), active(2, 5)]
      const calls = mockApi({
        lookup: () => full(devices, { defaultChoice: { currentDefaultName: 'Phone 1' } }),
      })
      renderPanel('K7QX-2M9P')
      await userEvent.click(await screen.findByRole('radio', { name: /Phone 1/ }))
      const box = screen.getByRole('checkbox', { name: TEXT.makeDefault })
      await userEvent.click(box)
      await userEvent.click(box)
      await userEvent.click(screen.getByRole('radio', { name: /Phone 2/ }))
      await userEvent.click(screen.getByRole('button', { name: 'Turn off Phone 2 and connect' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toEqual([
        { action: 'new', name: 'Google Pixel 8', turnOff: [idOf(2)] },
      ])
    })

    it('replacing a device that is off never reads as a welcome back', async () => {
      let lookups = 0
      const off = (allowed: boolean) =>
        ({
          ...lookupData().options[2],
          enabled: false,
          turnOn: { default: allowed, allowed, disconnectedAt: null },
        }) as never
      const calls = mockApi({
        lookup: () =>
          ++lookups === 1
            ? full(one, { options: [closedNew, off(false)] })
            : HttpResponse.json({
                data: lookupData({
                  suggested: 'new',
                  activeDevices: [],
                  options: [{ type: 'new', allowed: true, warning: null, group: 'main' }, off(true)],
                }),
              }),
      })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'Your plan covers 1 active device' })
      await openOptions()
      await userEvent.click(screen.getByRole('button', { name: /^Replace another device/ }))
      await userEvent.click(screen.getByRole('radio', { name: /Shop phone/ }))
      await userEvent.click(screen.getByRole('button', { name: TEXT.carryOn }))
      expect(
        screen.getByRole('button', { name: 'Turn off Phone 1 and replace Shop phone' })
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: TEXT.replaceKeepOff })).toBeInTheDocument()
      expect(screen.getByText(/That phone stops sending/)).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
      await screen.findByRole('heading', { name: 'Replace Shop phone?' })
      expect(screen.getByText(/That phone stops sending/)).toBeInTheDocument()
      await userEvent.click(screen.getByRole('button', { name: 'Replace Shop phone' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals).toEqual([
        { action: 'reconnect', deviceId: OTHER_ID, turnOn: true },
      ])
    })

    it('shows the fitting screen when the device asked about was deleted in the other tab', async () => {
      const old = {
        type: 'reconnect' as const,
        deviceId: OTHER_ID,
        name: 'Shop phone',
        brand: 'samsung',
        model: 'SM-A346E',
        lastSeenAt: null,
        enabled: true,
        match: 'same-phone',
        warning: null,
        allowed: true,
        group: 'main' as const,
      }
      let lookups = 0
      const calls = mockApi({
        lookup: () =>
          ++lookups === 1
            ? full(one, { suggested: OTHER_ID, options: [closedNew, old] })
            : room(),
      })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'Welcome back, Shop phone' })
      await comeBack(() => lookups)
      await userEvent.click(await screen.findByRole('button', { name: 'Connect' }))
      await screen.findByText(TEXT.done)
      expect(calls.approvals[0]).toMatchObject({ action: 'new' })
    })

    it('stops when the code ended while the user was away', async () => {
      let lookups = 0
      mockApi({
        lookup: () => (++lookups === 1 ? full(one) : HttpResponse.json({}, { status: 404 })),
      })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: 'Your plan covers 1 active device' })
      await comeBack(() => lookups)
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: /^Turn off/ })).toBeNull()
      )
    })
  })

  it('asks which device this phone was, with a plain reminder under the choice', async () => {
    const w1 = 'Choose this only if it is the same phone.'
    const base = lookupData()
    const calls = mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({
            suggested: null,
            options: base.options.map((option) =>
              option.type === 'reconnect' && option.group === 'main'
                ? { ...option, match: 'unknown', warning: { code: 'W1', text: w1 } }
                : option
            ),
          }),
        }),
    })
    renderPanel('K7QX-2M9P')

    const group = await screen.findByRole('group', { name: TEXT.question })
    expect(group.tagName).toBe('FIELDSET')
    // Only devices that may be this phone, and the way to a new one
    expect(within(group).getAllByRole('radio')).toHaveLength(2)
    expect(screen.queryByText('Shop phone')).toBeNull()
    const yes = screen.getByRole('radio', { name: /^Yes, it is Pixel 8/ })
    expect(yes).not.toBeChecked()
    expect(screen.queryByText(w1)).toBeNull()
    await userEvent.click(yes)
    const reminder = screen.getByText(w1)
    expect(reminder).toHaveClass('text-muted-foreground')
    expect(reminder.querySelector('svg')).toBeNull()
    expect(yes).toHaveAccessibleDescription(w1)
    expect(yes).not.toHaveAccessibleName(/same phone/)

    await userEvent.click(screen.getByRole('radio', { name: TEXT.addNew }))
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'new', name: 'Google Pixel 8' }])
  })

  it('finds the old device of a phone after a factory reset in the options', async () => {
    const data = lookupData({ suggested: 'new' })
    data.options = data.options.map((option) =>
      option.type === 'reconnect' && option.deviceId === DEVICE_ID
        ? { ...option, match: 'other', group: 'replace' }
        : option
    )
    const calls = mockApi({ lookup: () => HttpResponse.json({ data }) })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: 'Connect Google Pixel 8?' })
    await openOptions()
    await userEvent.click(screen.getByRole('button', { name: /^I used this phone before/ }))
    // Same brand and model only
    expect(screen.getAllByRole('radio')).toHaveLength(1)
    await userEvent.click(screen.getByRole('radio', { name: /Pixel 8/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect Pixel 8' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'reconnect', deviceId: DEVICE_ID }])
  })

  it('puts the server message behind an info icon and selects nothing on another network', async () => {
    const message =
      'Choose the device only if it is this same phone. If not, click Cancel.'
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({
            mode: 'reconnect-only',
            suggested: null,
            message,
            options: [{ ...lookupData().options[0], match: 'unknown' } as never],
          }),
        }),
    })
    renderPanel('K7QX-2M9P')

    // No warning box: the text opens from the icon
    const hint = await screen.findByRole('button', { name: 'Help with this choice' })
    expect(screen.queryByText(message)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(hint)
    expect(await screen.findByText(message)).toBeInTheDocument()
    const only = screen.getByRole('radio', { name: /^Yes, it is Pixel 8/ })
    expect(only).not.toBeChecked()
    expect(
      screen.queryByRole('radio', { name: TEXT.addNew })
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeDisabled()
    await userEvent.click(only)
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
  })

  it('hides the code and asks for it when the networks differ', async () => {
    const calls = mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({ mustTypeCode: true, sameNetwork: false }),
        }),
    })
    renderPanel('K7QX-2M9P')

    const field = await screen.findByLabelText(TEXT.codeLabel)
    expect(screen.queryByText('K7QX-2M9P')).not.toBeInTheDocument()
    // No paragraph: the reason opens from the icon, one line says where the code is
    expect(screen.queryByText(TEXT.typeCode)).not.toBeInTheDocument()
    expect(field).toHaveAccessibleDescription(TEXT.codeWhere)
    await userEvent.click(screen.getByRole('button', { name: 'Why type the code' }))
    expect(await screen.findByText(TEXT.typeCode)).toBeInTheDocument()

    // Connect waits for a complete code instead of showing an error
    const connect = screen.getByRole('button', { name: 'Reconnect' })
    expect(connect).toBeDisabled()
    await userEvent.type(field, 'k7qx')
    expect(connect).toBeDisabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // Enter on a code that is not complete explains, and sends nothing
    await userEvent.type(field, '{Enter}', { skipClick: true })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Check the code. It has 8 letters and numbers.'
    )
    expect(calls.approvals).toEqual([])

    await userEvent.type(field, '-2m9p', { skipClick: true })
    expect(connect).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(connect)
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, typedCode: 'K7QX2M9P' },
    ])
  })

  it('shows the plan limit text from the server and lets the user choose again', async () => {
    const m2 =
      'Your plan allows 2 active devices. To connect this phone, choose a device below. This phone takes its place.'
    mockApi({
      approve: () =>
        HttpResponse.json({ error: m2, code: 'DEVICE_LIMIT' }, { status: 409 }),
    })
    renderPanel('K7QX-2M9P')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Reconnect' })
    )
    expect(await screen.findByText(m2)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
  })

  it('cancels the request', async () => {
    const calls = mockApi()
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(
      await screen.findByRole('heading', { name: TEXT.cancelledTitle })
    ).toBeInTheDocument()
    expect(calls.denials).toEqual(['K7QX2M9P'])
    expect(calls.approvals).toEqual([])
  })

  it('tells a second tab of the same user that the request is approved', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({ data: lookupData({ status: 'approved' }) }),
    })
    renderPanel('K7QX-2M9P')
    expect(
      await screen.findByRole('heading', { name: TEXT.alreadyTitle })
    ).toBeInTheDocument()
  })

  it('shows the M1 text and no connect button for a phone of another account', async () => {
    const m1 =
      'This phone is connected to another textbee account. Log in to that account. To use this phone with a new account, open the textbee app, go to Settings and tap Disconnect Device first.'
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({ mode: 'blocked', suggested: null, message: m1, options: [] }),
        }),
    })
    renderPanel('K7QX-2M9P')

    // A blocked request keeps its warning box, never the quiet hint
    expect(await screen.findByRole('alert')).toHaveTextContent(m1)
    expect(
      screen.queryByRole('button', { name: 'Help with this choice' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Reconnect' })
    ).not.toBeInTheDocument()
  })

  it('shows the unverified email line', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({ data: lookupData({ emailVerified: false }) }),
    })
    renderPanel('K7QX-2M9P')
    expect(await screen.findByText(TEXT.unverified)).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Resend verification email' })
    ).toBeInTheDocument()
  })

  it('says how long to wait when the resend is refused', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({ data: lookupData({ emailVerified: false }) }),
    })
    server.use(
      http.post(`${API_BASE_URL}/auth/send-email-verification-email`, () =>
        HttpResponse.json(
          { error: 'You can request another verification email in 3 minutes.' },
          { status: 429 }
        )
      )
    )
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('button', { name: 'Resend verification email' }))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'You can request another verification email in 3 minutes.',
        })
      )
    )
  })

  it('shows both places when the countries differ, and none when one is not known', async () => {
    let browserFrom = 'Germany (approximate)'
    mockApi({ lookup: () => HttpResponse.json({ data: lookupData({ browserFrom }) }) })
    const { unmount } = renderPanel('K7QX-2M9P')
    expect(
      await screen.findByText(
        'The phone: Canada (approximate). This browser: Germany (approximate).'
      )
    ).toBeInTheDocument()
    unmount()
    browserFrom = 'Unknown place'
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(screen.queryByText(/^The phone:/)).toBeNull()
  })

  it('ends in an expired state with a way to a new code when time runs out', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({
            expiresAt: new Date(Date.now() + 1200).toISOString(),
          }),
        }),
    })
    renderPanel('K7QX-2M9P')

    await screen.findByRole('button', { name: 'Reconnect' })
    expect(
      await screen.findByRole('heading', { name: TEXT.expiredTitle }, { timeout: 3000 })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Enter a new code' }))
    expect(screen.getByLabelText('Enter the code shown in the app')).toHaveValue('')
  })
})

describe('link page answers that stop the flow', () => {
  it('shows a 503 with the server text, a retry and the way back', async () => {
    const calls = mockApi({
      lookup: () =>
        HttpResponse.json(
          {
            error: 'Sign-in is not available right now. Use an API key instead.',
            code: 'DEVICE_LINKS_OFF',
          },
          { status: 503 }
        ),
    })
    renderPanel('K7QX-2M9P')
    expect(
      await screen.findByRole('heading', { name: 'Sign-in not available' })
    ).toBeInTheDocument()
    expect(
      screen.getByText('Sign-in is not available right now. Use an API key instead.')
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toHaveAttribute(
      'href',
      '/dashboard'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls.lookups).toEqual(['K7QX2M9P', 'K7QX2M9P']))
  })

  it('shows the text of an account that cannot connect, with the next steps', async () => {
    const text = 'This account cannot connect a phone. Contact support.'
    mockApi({
      approve: () => HttpResponse.json({ error: text }, { status: 403 }),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Reconnect' })
    )
    expect(await screen.findByRole('heading', { name: text })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enter another code' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to dashboard' })).toBeInTheDocument()
  })
})

describe('code handed over by the dashboard', () => {
  it('uses the stored code as typed, removes it and offers the way back', async () => {
    window.sessionStorage.setItem(STORE_KEY, 'K7QX2M9P')
    const calls = mockApi({
      lookup: () =>
        HttpResponse.json({ data: lookupData({ mustTypeCode: true }) }),
    })
    renderPanel()

    await screen.findByRole('button', { name: 'Reconnect' })
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull()
    expect(calls.lookups).toEqual(['K7QX2M9P'])
    // Typed already: the page does not ask again and shows the code
    expect(screen.queryByLabelText(TEXT.codeLabel)).not.toBeInTheDocument()
    expect(screen.getByText('K7QX-2M9P')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, typedCode: 'K7QX2M9P' },
    ])
    expect(
      screen.getByRole('link', { name: 'Go to dashboard' })
    ).toHaveAttribute('href', '/dashboard')
  })

  it('ignores and removes a stored code when the address has one', async () => {
    window.sessionStorage.setItem(STORE_KEY, 'AAAABBBB')
    const calls = mockApi({
      lookup: () =>
        HttpResponse.json({ data: lookupData({ mustTypeCode: true }) }),
    })
    renderPanel('K7QX-2M9P')

    expect(await screen.findByLabelText(TEXT.codeLabel)).toBeInTheDocument()
    expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull()
    expect(calls.lookups).toEqual(['K7QX2M9P'])
  })
})

describe('account switch', () => {
  // In production the login library answers with an address on its own
  // site setting, which is another site than the app
  const OTHER_SITE = 'https://textbee.dev/link-device?code=K7QX-2M9P'

  afterEach(() => window.history.replaceState(null, '', '/'))

  it('logs out and loads this page on the current site, code kept', async () => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P')
    signOutMock.mockResolvedValue({ url: OTHER_SITE })
    mockApi()
    renderPanel('K7QX-2M9P')
    await switchAndConfirm()
    await waitFor(() =>
      expect(loadPage).toHaveBeenCalledWith('/link-device?code=K7QX-2M9P')
    )
    expect(signOutMock).toHaveBeenCalledWith({ redirect: false })
    expect(loadPage).not.toHaveBeenCalledWith(OTHER_SITE)
  })

  it('returns to the address as it is now, without a refused code', async () => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P')
    signOutMock.mockResolvedValue({ url: OTHER_SITE })
    mockApi({ lookup: () => HttpResponse.json({}, { status: 404 }) })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('alert')
    expect(window.location.search).toBe('')
    await switchAndConfirm()
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/link-device'))
  })

  it('never returns to another page of this site', async () => {
    window.history.replaceState(null, '', '/dashboard')
    signOutMock.mockResolvedValue({ url: OTHER_SITE })
    mockApi()
    renderPanel('K7QX-2M9P')
    await switchAndConfirm()
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/link-device'))
  })

  it('still loads this page when signing out fails', async () => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P')
    signOutMock.mockRejectedValue(new Error('network down'))
    mockApi()
    renderPanel('K7QX-2M9P')
    await switchAndConfirm()
    await waitFor(() =>
      expect(loadPage).toHaveBeenCalledWith('/link-device?code=K7QX-2M9P')
    )
  })
})

describe('link page review fixes', () => {
  it('asks only for the connect when the list holds just a new device', async () => {
    const calls = mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({
            suggested: null,
            options: [{ type: 'new', allowed: true, warning: null, group: 'main' }],
          }),
        }),
    })
    renderPanel('K7QX-2M9P')

    await screen.findByRole('heading', { name: 'Connect Google Pixel 8?' })
    expect(screen.queryByRole('radio')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'new', name: 'Google Pixel 8' }])
  })

  it('asks for the code when approve says it must be typed', async () => {
    const mismatch = 'The code does not match the code on the phone.'
    let answer = () =>
      HttpResponse.json(
        { error: mismatch, code: 'TYPED_CODE' },
        { status: 400 }
      ) as Response
    const calls = mockApi({ approve: () => answer() })
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P')
    renderPanel('K7QX-2M9P')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Reconnect' })
    )
    const field = await screen.findByLabelText(TEXT.codeLabel)
    // The code from the address leaves it once it must be typed
    expect(window.location.search).toBe('')
    window.history.replaceState(null, '', '/')
    // Nothing was typed, so no error: the help line and the icon explain
    expect(screen.queryByText(mismatch)).not.toBeInTheDocument()
    expect(field).toHaveAccessibleDescription(TEXT.codeWhere)
    expect(screen.queryByText('K7QX-2M9P')).not.toBeInTheDocument()
    expect(screen.queryByText(TEXT.typeCode)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Why type the code' })).toBeInTheDocument()
    const connect = screen.getByRole('button', { name: 'Reconnect' })
    expect(connect).toBeDisabled()

    // A wrong typed code shows the server's message
    await userEvent.type(field, 'AAAAAAAA')
    await userEvent.click(connect)
    expect(await screen.findByText(mismatch)).toBeInTheDocument()
    expect(field).toHaveAccessibleDescription(`${TEXT.codeWhere} ${mismatch}`)

    // Enter with a complete code sends it
    answer = () => HttpResponse.json({ data: { status: 'approved' } })
    await userEvent.clear(field)
    await userEvent.type(field, 'K7QX2M9P{Enter}')
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID },
      { action: 'reconnect', deviceId: DEVICE_ID, typedCode: 'AAAAAAAA' },
      { action: 'reconnect', deviceId: DEVICE_ID, typedCode: 'K7QX2M9P' },
    ])
  })

  it('sends one approval for a double press', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls: unknown[] = []
    mockApi()
    server.use(
      http.post(
        `${API_BASE_URL}/auth/device-links/:code/approve`,
        async ({ request }) => {
          calls.push(await request.json())
          await gate
          return HttpResponse.json({ data: { status: 'approved' } })
        }
      )
    )
    renderPanel('K7QX-2M9P')
    const connect = await screen.findByRole('button', { name: 'Reconnect' })
    await userEvent.click(connect)
    await userEvent.click(connect)
    release()
    await screen.findByText(TEXT.done)
    expect(calls).toHaveLength(1)
  })

  it('loads the request once and not again on focus, reconnect or visibility', async () => {
    const calls = mockApi()
    // The session provider reads the session again when the browser is back online
    server.use(http.get('*/api/auth/session', () => HttpResponse.json({})))
    renderPanel('K7QX-2M9P')
    await screen.findByRole('button', { name: 'Reconnect' })

    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('online'))
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls.lookups).toEqual(['K7QX2M9P'])
  })

  it('leads an ended login to log in and back, with no error on the page', async () => {
    window.history.pushState({}, '', '/link-device?code=K7QX-2M9P')
    mockApi({
      lookup: () =>
        HttpResponse.json(
          { error: 'Unauthorized', code: 'AUTH_INVALID' },
          { status: 401 }
        ),
    })
    signOutMock.mockResolvedValue({ url: 'https://textbee.dev/login' })
    renderPanel('K7QX-2M9P')
    await waitFor(() =>
      expect(loadPage).toHaveBeenCalledWith(
        '/login?redirect=%2Flink-device%3Fcode%3DK7QX-2M9P'
      )
    )
    expect(signOutMock).toHaveBeenCalledWith({ redirect: false })
    expect(screen.queryByRole('heading', { level: 2 })).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    window.history.pushState({}, '', '/')
  })

  it('offers nothing to approve inside a frame', async () => {
    const calls = mockApi()
    window.sessionStorage.setItem(STORE_KEY, 'K7QX2M9P')
    const top = vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    try {
      renderPanel('K7QX-2M9P')
      expect(await screen.findByText(TEXT.framed)).toBeInTheDocument()
      expect(screen.queryByRole('button')).not.toBeInTheDocument()
      expect(calls.lookups).toEqual([])
      expect(window.sessionStorage.getItem(STORE_KEY)).toBeNull()
    } finally {
      top.mockRestore()
    }
  })

  it('shows any other 400 as a normal error, with no code field', async () => {
    const text = 'This choice is not available. Reload the page.'
    mockApi({
      approve: () => HttpResponse.json({ error: text }, { status: 400 }),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Reconnect' })
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    expect(screen.queryByLabelText(TEXT.codeLabel)).not.toBeInTheDocument()
    expect(screen.getByText('K7QX-2M9P')).toBeInTheDocument()
  })

  it('reads the choices again after a refusal and keeps the reason on screen', async () => {
    let lookups = 0
    const text = 'This choice is not available. Reload the page.'
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data:
            ++lookups === 1
              ? lookupData()
              : lookupData({
                  suggested: 'new',
                  options: [{ type: 'new', allowed: true, warning: null, group: 'main' }],
                }),
        }),
      approve: () => HttpResponse.json({ error: text }, { status: 400 }),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    // Its device was deleted in another tab
    await screen.findByRole('heading', { name: 'Connect Google Pixel 8?' })
    expect(screen.getByRole('alert')).toHaveTextContent(text)
  })

  it('stops to say "Welcome back" when another phone took the device over meanwhile', async () => {
    let lookups = 0
    mockApi({
      lookup: () => {
        const data = lookupData()
        if (++lookups === 1) return HttpResponse.json({ data })
        return HttpResponse.json({
          data: lookupData({
            suggested: null,
            options: data.options.map((option) =>
              option.type === 'reconnect' && option.deviceId === DEVICE_ID
                ? { ...option, match: 'other', group: 'replace' }
                : option
            ),
          }),
        })
      },
      approve: () => HttpResponse.json({ error: 'Not available.' }, { status: 400 }),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await screen.findByRole('heading', { name: 'Connect Google Pixel 8?' })
    expect(screen.queryByRole('button', { name: 'Reconnect' })).toBeNull()
  })

  it('a press right after such a change turns nothing off', async () => {
    pressGap.ms = 60_000
    let lookups = 0
    const data = lookupData({
      deviceLimit: { limit: 1, active: 1, reached: true },
      activeDevices: [
        {
          deviceId: OTHER_ID,
          name: 'Shop phone',
          brand: 'samsung',
          model: 'SM-A346E',
          lastSeenAt: new Date().toISOString(),
          isDefault: false,
          hasOwnWebhook: false,
        },
      ],
    })
    const options = data.options.map((option) =>
      option.type === 'new' ? { ...option, allowed: false } : option
    )
    const calls = mockApi({
      lookup: () =>
        HttpResponse.json({
          data: {
            ...data,
            ...(++lookups > 1 && { suggested: null }),
            options: options.map((option) =>
              lookups > 1 && option.type === 'reconnect' && option.deviceId === DEVICE_ID
                ? { ...option, match: 'other', group: 'replace' }
                : option
            ),
          },
        }),
    })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('button', { name: 'Reconnect' })
    window.dispatchEvent(new Event('focus'))
    await userEvent.click(
      await screen.findByRole('button', { name: 'Turn off Shop phone and connect' })
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls.approvals).toEqual([])
  })

  it('keeps the typed code when the user goes to another screen and back', async () => {
    mockApi({
      lookup: () => HttpResponse.json({ data: lookupData({ mustTypeCode: true }) }),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.type(await screen.findByLabelText(TEXT.codeLabel), 'k7qx2m9p')
    await userEvent.click(screen.getByRole('button', { name: TEXT.addNew }))
    expect(screen.getByLabelText(TEXT.codeLabel)).toHaveValue('K7QX-2M9P')
    await userEvent.click(screen.getByRole('button', { name: TEXT.back }))
    expect(screen.getByLabelText(TEXT.codeLabel)).toHaveValue('K7QX-2M9P')
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
  })

  it('sends no lookup in a frame from the first render after hydration', async () => {
    const calls = mockApi()
    const panel = (
      <LinkDevicePanel
        addressCode='K7QX-2M9P'
        sessionEmail='session@example.com'
      />
    )
    const container = document.createElement('div')
    container.innerHTML = renderToString(panel)
    document.body.appendChild(container)
    const top = vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    try {
      let root: ReturnType<typeof hydrateRoot> | undefined
      await act(async () => {
        root = hydrateRoot(container, panel)
      })
      expect(container).toHaveTextContent(TEXT.framed)
      expect(container.querySelector('button')).toBeNull()
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(calls.lookups).toEqual([])
      act(() => root?.unmount())
    } finally {
      top.mockRestore()
      container.remove()
    }
  })

  it('counts down from the seconds the server sends, not the browser clock', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({
            secondsLeft: 1,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
          }),
        }),
    })
    renderPanel('K7QX-2M9P')
    expect(
      await screen.findByRole('heading', { name: TEXT.expiredTitle }, { timeout: 3000 })
    ).toBeInTheDocument()
  })

  it('corrects a browser clock that runs ahead with the Date header', async () => {
    const browserNow = Date.now()
    // The server's clock is 5 minutes behind; 40 seconds are left on it
    const serverNow = browserNow - 5 * 60 * 1000
    mockApi({
      lookup: () =>
        HttpResponse.json(
          {
            data: lookupData({
              expiresAt: new Date(serverNow + 40 * 1000).toISOString(),
            }),
          },
          { headers: { Date: new Date(serverNow).toUTCString() } }
        ),
    })
    renderPanel('K7QX-2M9P')
    expect(await screen.findByRole('timer')).toHaveTextContent(/^0:(3\d|4[01])$/)
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
    expect(screen.queryByText(TEXT.expired)).not.toBeInTheDocument()
  })
})

describe('make the new phone the default device', () => {
  const BOX = TEXT.makeDefault
  const WITH_DEFAULT =
    'Sends without a device ID go to the default device. Now: Office phone.'
  const WITHOUT_DEFAULT =
    'Sends without a device ID go to the device that was active last. Tick this to always use this device.'

  const findBox = async () => {
    await openOptions()
    return screen.getByRole('checkbox', { name: BOX })
  }

  function lookupWith(over: Partial<DeviceLinkLookup>) {
    return () => HttpResponse.json({ data: lookupData({ suggested: 'new', ...over }) })
  }

  it('offers an unticked box with the current default under a new device', async () => {
    mockApi({ lookup: lookupWith({ defaultChoice: { currentDefaultName: 'Office phone' } }) })
    renderPanel('K7QX-2M9P')

    const box = await findBox()
    expect(box).not.toBeChecked()
    expect(box).toHaveAccessibleDescription(WITH_DEFAULT)
  })

  it('explains the last active phone when the account has no default', async () => {
    mockApi({ lookup: lookupWith({ defaultChoice: { currentDefaultName: null } }) })
    renderPanel('K7QX-2M9P')

    expect(await findBox()).toHaveAccessibleDescription(
      WITHOUT_DEFAULT
    )
  })

  it('shows the default device name as plain text', async () => {
    mockApi({
      lookup: lookupWith({ defaultChoice: { currentDefaultName: '<b>Shop</b>' } }),
    })
    const { container } = renderPanel('K7QX-2M9P')
    await findBox()
    expect(
      screen.getByText(
        paragraphText('Sends without a device ID go to the default device. Now: <b>Shop</b>.')
      )
    ).toBeInTheDocument()
    expect(container.querySelector('b')).toBeNull()
  })

  it('sends makeDefault only when the box is ticked', async () => {
    const calls = mockApi({
      lookup: lookupWith({ defaultChoice: { currentDefaultName: 'Office phone' } }),
    })
    renderPanel('K7QX-2M9P')

    await userEvent.click(await findBox())
    expect(screen.getByRole('checkbox', { name: BOX })).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'new', name: 'Google Pixel 8', makeDefault: true },
    ])
  })

  it('sends no makeDefault without the tick', async () => {
    const calls = mockApi({
      lookup: lookupWith({ defaultChoice: { currentDefaultName: 'Office phone' } }),
    })
    renderPanel('K7QX-2M9P')

    await findBox()
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'new', name: 'Google Pixel 8' }])
  })

  it('shows no box for a reconnect and never sends it', async () => {
    const calls = mockApi({
      lookup: lookupWith({
        suggested: DEVICE_ID,
        defaultChoice: { currentDefaultName: 'Office phone' },
      }),
    })
    renderPanel('K7QX-2M9P')

    // Ticked for the new device, then the user goes back to the reconnect
    await userEvent.click(await screen.findByRole('button', { name: TEXT.addNew }))
    await userEvent.click(await findBox())
    await userEvent.click(screen.getByRole('button', { name: TEXT.back }))
    expect(screen.queryByRole('checkbox', { name: BOX })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'reconnect', deviceId: DEVICE_ID }])
  })

  it.each([
    ['null', { defaultChoice: null }],
    ['missing', {}],
  ])('shows no box when the answer has defaultChoice %s', async (_name, over) => {
    const calls = mockApi({ lookup: lookupWith(over) })
    renderPanel('K7QX-2M9P')

    await openOptions()
    expect(screen.getByLabelText('Name')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'new', name: 'Google Pixel 8' }])
  })
})

describe('turn this device on', () => {
  const BOX = 'Turn this device on'
  type Box = { default: boolean; allowed: boolean; disconnectedAt?: string | null }
  // The suggested device, turned off, with the box the server sends
  const offLookup = (turnOn: Box | null | undefined, over: Partial<DeviceLinkLookup> = {}) => {
    const data = lookupData(over)
    const [first, ...rest] = data.options
    return () =>
      HttpResponse.json({
        data: {
          ...data,
          options: [{ ...first, enabled: false, turnOn }, ...rest],
        },
      })
  }
  const disconnectedAt = new Date(new Date().getFullYear(), 10, 27, 12).toISOString()

  // The only place on the plan is taken by the shop phone, until it is free
  const lockedAndFreed = () => ({
    locked: offLookup(
      { default: false, allowed: false, disconnectedAt },
      {
        deviceLimit: { limit: 1, active: 1, reached: true },
        activeDevices: [
          {
            deviceId: OTHER_ID,
            name: 'Shop phone',
            brand: 'samsung',
            model: 'SM-A346E',
            lastSeenAt: null,
            isDefault: false,
            hasOwnWebhook: false,
          },
        ],
      }
    ),
    freed: offLookup(
      { default: true, allowed: true, disconnectedAt },
      { deviceLimit: { limit: 1, active: 0, reached: false }, activeDevices: [] }
    ),
  })
  const FULL_TITLE = 'Pixel 8 is off, and your plan is full'

  it('turned off in the account: ticked, with the date, and sends turnOn true', async () => {
    const calls = mockApi({
      lookup: offLookup({ default: true, allowed: true, disconnectedAt }),
    })
    renderPanel('K7QX-2M9P')

    const box = await screen.findByRole('checkbox', { name: BOX })
    expect(box).toBeChecked()
    expect(box).toBeEnabled()
    expect(box).toHaveAccessibleDescription(
      'Turned off on 27 Nov.'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: true },
    ])
  })

  it('sends turnOn false when the user unticks the box', async () => {
    const calls = mockApi({
      lookup: offLookup({ default: true, allowed: true, disconnectedAt }),
    })
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('checkbox', { name: BOX }))
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: false },
    ])
  })

  it('turned off by the user: unticked, says so, and the user can tick it', async () => {
    const calls = mockApi({
      lookup: offLookup({ default: false, allowed: true, disconnectedAt: null }),
    })
    renderPanel('K7QX-2M9P')

    const box = await screen.findByRole('checkbox', { name: BOX })
    expect(box).not.toBeChecked()
    expect(box).toHaveAccessibleDescription(
      'You turned this device off. It stays off unless you tick this.'
    )
    await userEvent.click(box)
    expect(box).toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: true },
    ])
  })

  it('turned off by the user, ticked by default in choose mode: says how to keep it off', async () => {
    const calls = mockApi({
      lookup: offLookup({ default: true, allowed: true, disconnectedAt: null }),
    })
    renderPanel('K7QX-2M9P')

    const box = await screen.findByRole('checkbox', { name: BOX })
    expect(box).toBeChecked()
    expect(box).toHaveAccessibleDescription(
      'You turned this device off. Untick this to keep it off.'
    )
    // The line follows the default, not the current tick
    await userEvent.click(box)
    expect(box).toHaveAccessibleDescription(TEXT.turnedOffBySelfTicked)
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: false },
    ])
  })

  it('at the limit: asks which device goes, or keeps this one off', async () => {
    const calls = mockApi({ lookup: lockedAndFreed().locked })
    renderPanel('K7QX-2M9P')

    await screen.findByRole('heading', { name: FULL_TITLE })
    expect(screen.getByText(divText('Shop phone is your active device.'))).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: BOX })).toBeNull()
    // This phone keeps its own device ID, so there is no new one to change to
    expect(
      screen.getByRole('button', { name: 'Turn off Shop phone and reconnect' })
    ).toHaveAccessibleDescription(
      'Shop phone stops sending and receiving SMS. Its waiting and scheduled messages fail. If your code uses its device ID, change it.'
    )
    // A new device, its name, the default and a replace stay one press away
    await userEvent.click(screen.getByRole('button', { name: TEXT.addNew }))
    expect(screen.getByRole('button', { name: TEXT.options })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: TEXT.back }))
    await userEvent.click(screen.getByRole('button', { name: TEXT.keepOff }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: false },
    ])
  })

  it('spins only the button that was pressed', async () => {
    mockApi({ lookup: lockedAndFreed().locked, approve: () => new Promise(() => {}) })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: TEXT.keepOff }))
    const buttons = screen
      .getAllByRole('button')
      .filter((button) => button.querySelector('.animate-spin'))
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveTextContent(TEXT.keepOff)
  })

  it('at the limit: turns the other device off and this one on', async () => {
    const calls = mockApi({ lookup: lockedAndFreed().locked })
    renderPanel('K7QX-2M9P')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Turn off Shop phone and reconnect' })
    )
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: true, turnOff: [OTHER_ID] },
    ])
  })

  it('at the limit with an older server: its way to Devices, and the phone can still connect off', async () => {
    mockApi({
      lookup: offLookup(
        { default: false, allowed: false, disconnectedAt },
        { deviceLimit: { limit: 2, active: 2, reached: true } }
      ),
    })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: FULL_TITLE })
    expect(screen.getByText(TEXT.turnOffInDevices)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: TEXT.openDevices })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: TEXT.keepOff })).toBeEnabled()
    expect(screen.queryByText(/^Choose/)).toBeNull()
  })

  it('a change of the box ends the failed approval, so the screen is what is sent', async () => {
    let approvals = 0
    const calls = mockApi({
      lookup: offLookup({ default: true, allowed: true, disconnectedAt }),
      approve: () =>
        ++approvals === 1
          ? HttpResponse.error()
          : HttpResponse.json({ data: { status: 'approved' } }),
    })
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('checkbox', { name: BOX }))
    expect(screen.queryByText(TEXT.failed)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: true },
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: false },
    ])
  })

  it('reads the choices again on return to the page, quietly, once a device was turned off', async () => {
    let lookups = 0
    const { locked, freed } = lockedAndFreed()
    const calls = mockApi({ lookup: () => (++lookups === 1 ? locked() : freed()) })
    renderPanel('K7QX-2M9P')

    await screen.findByRole('heading', { name: FULL_TITLE })
    window.dispatchEvent(new Event('focus'))
    expect(await screen.findByRole('checkbox', { name: BOX })).toBeChecked()
    // The same device, with room now
    expect(screen.getByRole('heading', { name: 'Welcome back, Pixel 8' })).toBeInTheDocument()
    expect(calls.lookups).toHaveLength(2)
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: true },
    ])
  })

  it('sends the browser model with the quiet second read', async () => {
    Object.defineProperty(navigator, 'userAgentData', {
      configurable: true,
      value: {
        getHighEntropyValues: vi.fn().mockResolvedValue({ model: 'Pixel 8', platform: 'Android' }),
      },
    })
    try {
      const calls = mockApi({
        lookup: offLookup(
          { default: false, allowed: false, disconnectedAt },
          { deviceLimit: { limit: 2, active: 2, reached: true } }
        ),
      })
      renderPanel('K7QX-2M9P')
      await screen.findByRole('heading', { name: FULL_TITLE })
      window.dispatchEvent(new Event('focus'))
      await waitFor(() => expect(calls.lookupUrls).toHaveLength(2))
      const query = new URL(calls.lookupUrls[1]).searchParams
      expect(query.get('browserModel')).toBe('Pixel 8')
      expect(query.get('browserPlatform')).toBe('Android')
    } finally {
      delete (navigator as Navigator & { userAgentData?: unknown }).userAgentData
    }
  })

  it('offers "Check again" on the full screen', async () => {
    let lookups = 0
    const { locked, freed } = lockedAndFreed()
    mockApi({ lookup: () => (++lookups === 1 ? locked() : freed()) })
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('button', { name: TEXT.checkAgain }))
    expect(await screen.findByRole('checkbox', { name: BOX })).toBeEnabled()
  })

  it('runs one check at a time and uses only its answer', async () => {
    const { locked, freed } = lockedAndFreed()
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let lookups = 0
    const calls = mockApi({
      lookup: async () => {
        lookups += 1
        if (lookups === 1) return locked()
        await gate
        return freed()
      },
    })
    // The session provider reads the session again when the page becomes visible
    server.use(http.get('*/api/auth/session', () => HttpResponse.json({})))
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: FULL_TITLE })

    window.dispatchEvent(new Event('focus'))
    await screen.findByText(TEXT.checking)
    // Past the gap between checks, but the first check still runs
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 10_000)
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(calls.lookups).toHaveLength(2)
    clock.mockRestore()

    release()
    expect(await screen.findByRole('checkbox', { name: BOX })).toBeEnabled()
    expect(calls.lookups).toHaveLength(2)
  })

  it('drops a failed approval when a check changed the choices, and keeps it when not', async () => {
    const { locked, freed } = lockedAndFreed()
    let lookups = 0
    let approvals = 0
    const calls = mockApi({
      lookup: () => (++lookups <= 2 ? locked() : freed()),
      approve: () =>
        ++approvals <= 2
          ? HttpResponse.error()
          : HttpResponse.json({ data: { status: 'approved' } }),
    })
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('button', { name: TEXT.keepOff }))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    // A check that changes nothing keeps the failed approval for "Try again"
    await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
    await screen.findByRole('button', { name: TEXT.checkAgain })
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(calls.approvals).toHaveLength(2))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    // Other choices: the old approval is gone, the button on screen decides
    await userEvent.click(screen.getByRole('button', { name: TEXT.checkAgain }))
    await screen.findByRole('checkbox', { name: BOX })
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: false },
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: false },
      { action: 'reconnect', deviceId: DEVICE_ID, turnOn: true },
    ])
  })

  it('keeps the choices on screen and says so when the check fails', async () => {
    let lookups = 0
    const { locked } = lockedAndFreed()
    mockApi({ lookup: () => (++lookups === 1 ? locked() : HttpResponse.error()) })
    renderPanel('K7QX-2M9P')

    await userEvent.click(await screen.findByRole('button', { name: TEXT.checkAgain }))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: TEXT.checkAgain })).toBeEnabled()
    expect(screen.getByRole('heading', { name: FULL_TITLE })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: TEXT.keepOff })).toBeEnabled()
  })

  it('writes the disconnect date with the year when it is another year, or no date', () => {
    expect(disconnectedText('2024-11-27T12:00:00.000Z')).toBe(
      'Turned off on 27 Nov 2024.'
    )
    expect(disconnectedText(null)).toBe('Turned off in your account.')
    expect(disconnectedText('not a date')).toBe(
      'Turned off in your account.'
    )
  })

  it('tags an off device on a list and shows its box only while it is chosen', async () => {
    mockApi({
      lookup: () => {
        const data = lookupData({ suggested: null })
        const [first, ...rest] = data.options
        return HttpResponse.json({
          data: {
            ...data,
            options: [
              {
                ...first,
                match: 'unknown',
                enabled: false,
                turnOn: { default: true, allowed: true, disconnectedAt },
              },
              ...rest,
            ],
          },
        })
      },
    })
    renderPanel('K7QX-2M9P')

    const yes = await screen.findByRole('radio', { name: /^Yes, it is Pixel 8\s*Off/ })
    expect(screen.queryByRole('checkbox', { name: BOX })).not.toBeInTheDocument()
    await userEvent.click(yes)
    expect(screen.getByRole('checkbox', { name: BOX })).toBeChecked()
    await userEvent.click(screen.getByRole('radio', { name: TEXT.addNew }))
    expect(screen.queryByRole('checkbox', { name: BOX })).not.toBeInTheDocument()
  })

  it('shows no box for a device that is on', async () => {
    const calls = mockApi()
    renderPanel('K7QX-2M9P')

    const connect = await screen.findByRole('button', { name: 'Reconnect' })
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    await userEvent.click(connect)
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'reconnect', deviceId: DEVICE_ID }])
  })

  it.each([
    ['null', null],
    ['missing', undefined],
  ])('shows no box for an off device when the server sends %s', async (_name, turnOn) => {
    const calls = mockApi({ lookup: offLookup(turnOn) })
    renderPanel('K7QX-2M9P')

    const connect = await screen.findByRole('button', { name: 'Reconnect' })
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    await userEvent.click(connect)
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([{ action: 'reconnect', deviceId: DEVICE_ID }])
  })
})

describe('account row and switching account', () => {
  function renderWith(name: string, email = 'session@example.com') {
    return renderWithProviders(
      <LinkDevicePanel
        sessionEmail={email}
        sessionName={name}
      />
    )
  }

  it('shows one grey line with the email under the code field', async () => {
    renderWith('Jane Doe')
    await screen.findByLabelText('Enter the code shown in the app')
    expect(screen.getByText(/^Signed in as/)).toHaveTextContent(
      'Signed in as session@example.com. Not you?'
    )
    expect(screen.queryByText('Jane Doe')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: TEXT.title })).toBeInTheDocument()
    expect(screen.getByText(TEXT.enterLine)).toBeInTheDocument()
  })

  it('shows a long email in full and lets it wrap', async () => {
    const longEmail = 'jane.alexandra.montgomery.smithson@very-long-company-name.example.com'
    renderWith('', longEmail)
    await screen.findByLabelText('Enter the code shown in the app')
    const line = screen.getByText(/^Signed in as/)
    expect(line).toHaveTextContent(longEmail)
    expect(line).toHaveClass('[overflow-wrap:anywhere]')
  })

  it('asks before switching and signs out only on the confirm button', async () => {
    renderWith('Jane Doe')
    const switchButton = await screen.findByRole('button', { name: 'Not you?' })
    await userEvent.click(switchButton)

    const dialog = await screen.findByRole('alertdialog', { name: 'Switch account?' })
    expect(dialog).toHaveTextContent(
      'You will be logged out of Jane Doe. Log in with the other account to come back to this page. The code keeps working until it expires.'
    )
    expect(signOutMock).not.toHaveBeenCalled()

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
    )
    expect(switchButton).toHaveFocus()
    expect(signOutMock).not.toHaveBeenCalled()
    expect(loadPage).not.toHaveBeenCalled()
    expect(screen.getByLabelText('Enter the code shown in the app')).toBeInTheDocument()
  })

  it('names the email in the dialog when the session has no name', async () => {
    renderWith('')
    await userEvent.click(await screen.findByRole('button', { name: 'Not you?' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'You will be logged out of session@example.com.'
    )
  })

  it('runs the sign-out path once on "Log out and switch"', async () => {
    signOutMock.mockResolvedValue({ url: 'https://textbee.dev/link-device' })
    renderWith('Jane Doe')
    await switchAndConfirm()
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/link-device'))
    expect(signOutMock).toHaveBeenCalledTimes(1)
    expect(signOutMock).toHaveBeenCalledWith({ redirect: false })
  })

  it('shows no account row inside a frame', async () => {
    const top = vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    try {
      renderWith('Jane Doe')
      expect(await screen.findByText(TEXT.framed)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Not you?' })).not.toBeInTheDocument()
      expect(screen.queryByText('Jane Doe')).not.toBeInTheDocument()
    } finally {
      top.mockRestore()
    }
  })
})

describe('approval title', () => {
  it('has the approval question as its only page title', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Welcome back, Pixel 8',
    })
    expect(title).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: TEXT.title })).not.toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })
})

describe('approval layout', () => {
  it('shows the short safety line when the networks match', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')
    expect(await screen.findByText(TEXT.shortSafety)).toBeInTheDocument()
    expect(screen.queryByText(TEXT.safety)).toBeNull()
  })

  it.each([
    ['the network match is weak', { strongSameNetwork: false }],
    ['the server does not say how sure it is', { strongSameNetwork: undefined }],
    ['the code must be typed', { mustTypeCode: true }],
  ])('shows the full safety text, small and grey, when %s', async (_, over) => {
    mockApi({ lookup: () => HttpResponse.json({ data: lookupData(over) }) })
    renderPanel('K7QX-2M9P')
    const note = await screen.findByText(TEXT.safety)
    expect(note).not.toHaveClass('text-foreground')
    expect(note.parentElement).toHaveClass('text-xs', 'text-muted-foreground')
    expect(TEXT.safety).toBe(
      'Only continue if you started this on a phone you have with you. If someone sent you this link or code, cancel.'
    )
    expect(screen.queryByText(TEXT.shortSafety)).toBeNull()
  })

  it('keeps words of the phone out of the title on a weak network match', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({
            suggested: 'new',
            strongSameNetwork: false,
            phone: { name: 'textbee support', brand: 'Google', model: 'Pixel 8' },
          }),
        }),
    })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: TEXT.unknownPhoneTitle })
    expect(screen.getByText(TEXT.sentName).parentElement).toHaveTextContent(
      'textbee support (name sent by the device)'
    )
  })

  it('keeps the email out of the heading', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')
    const title = await screen.findByRole('heading', {
      level: 1,
      name: 'Welcome back, Pixel 8',
    })
    expect(title).not.toHaveTextContent('session@example.com')
  })

  it('shows the time left only in the last minute, and says it once', async () => {
    mockApi({
      lookup: () => HttpResponse.json({ data: lookupData({ secondsLeft: 50 }) }),
    })
    renderPanel('K7QX-2M9P')
    const timer = await screen.findByRole('timer')
    expect(timer).toHaveTextContent(/^0:(50|4\d)$/)
    expect(timer.closest('p')).toHaveTextContent(/left$/)
    expect(screen.getByText(TEXT.oneMinute)).toHaveAttribute('role', 'status')
  })

  it('leaves the code out when it must be typed', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({ data: lookupData({ mustTypeCode: true }) }),
    })
    renderPanel('K7QX-2M9P')
    await screen.findByLabelText(TEXT.codeLabel)
    expect(screen.queryByText(/should show/)).toBeNull()
  })

  it('shows a warning as a line of text, with no box', async () => {
    mockApi({ lookup: () => HttpResponse.json({ data: lookupData({ suggested: 'new' }) }) })
    renderWithProviders(
      <LinkDevicePanel
        addressCode='K7QX-2M9P'
        preferredDevice={OTHER_ID}
        sessionEmail='session@example.com'
      />
    )
    const warning = (await screen.findByText(/That phone stops sending/))
      .parentElement as HTMLElement
    expect(warning.tagName).toBe('P')
    expect(warning).toHaveClass('text-warning')
    expect(warning).not.toHaveClass('border')
    expect(warning.className).not.toMatch(/\bbg-/)
  })
})

describe('one design', () => {
  const card = () => document.querySelector('.rounded-2xl.w-full')

  it('keeps the card from loading to the result', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')
    const look = card()?.className
    expect(look).toContain('max-w-[440px]')
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    // Its question would close when the answer comes
    expect(screen.queryByRole('button', { name: 'Not you?' })).not.toBeInTheDocument()

    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(card()?.className).toBe(look)
    expect(screen.getByRole('button', { name: 'Not you?' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await screen.findByRole('heading', { name: TEXT.cancelledTitle })
    expect(card()?.className).toBe(look)

    await userEvent.click(screen.getByRole('button', { name: 'Enter another code' }))
    await screen.findByRole('heading', { name: TEXT.title })
    expect(card()?.className).toBe(look)
  })

  it('shows a main button that waits for the code in grey, as on the code field', async () => {
    mockApi({ lookup: () => HttpResponse.json({ data: lookupData({ mustTypeCode: true }) }) })
    renderPanel('K7QX-2M9P')
    const button = await screen.findByRole('button', { name: 'Reconnect' })
    expect(button).toBeDisabled()
    expect(button).toHaveClass('disabled:bg-muted')
  })

  it('shows a main button that waits for a choice in grey', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({
            suggested: null,
            options: [{ ...lookupData().options[0], match: 'unknown' } as never],
          }),
        }),
    })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: TEXT.question })
    const button = screen.getByRole('button', { name: 'Reconnect' })
    expect(button).toBeDisabled()
    expect(button).toHaveClass('disabled:bg-muted')
  })

  it('keeps the colour of the button that runs', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    mockApi()
    server.use(
      http.post(`${API_BASE_URL}/auth/device-links/:code/approve`, async () => {
        await gate
        return HttpResponse.json({ data: { status: 'approved' } })
      })
    )
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    const running = screen.getByRole('button', { name: /Reconnect/ })
    expect(running).toBeDisabled()
    expect(running).not.toHaveClass('disabled:bg-muted')
    release()
    await screen.findByText(TEXT.done)
  })
})

// One test per row of the state table: what the user sees, and that a next
// step is always there without a reload
describe('every state has a next step', () => {
  const FIELD = 'Enter the code shown in the app'
  const notFound = (text?: string) => () =>
    HttpResponse.json(text ? { error: text } : {}, { status: 404 })

  // Answers in turn; the last one repeats
  function inTurn(...answers: Array<() => Response>) {
    let index = 0
    return () => answers[Math.min(index++, answers.length - 1)]()
  }

  async function typeAndContinue(code = 'k7qx2m9p') {
    const field = await screen.findByLabelText(FIELD)
    await userEvent.type(field, code)
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    return field as HTMLInputElement
  }

  afterEach(() => window.history.replaceState(null, '', '/'))

  it('enter, empty: Continue is off until the code is complete', async () => {
    mockApi()
    renderPanel()
    const field = await screen.findByLabelText(FIELD)
    const button = screen.getByRole('button', { name: 'Continue' })
    expect(field).toHaveValue('')
    expect(button).toBeDisabled()
    // Neutral while it waits for the code, not a faded accent
    expect(button).toHaveClass('disabled:bg-muted')
    await userEvent.type(field, 'k7qx')
    expect(field).toHaveValue('K7QX-')
    expect(button).toBeDisabled()
    await userEvent.type(field, '2m9p')
    expect(button).toBeEnabled()
    expect(button).not.toHaveClass('disabled:bg-muted')
  })

  it('enter, complete: Enter in the field submits', async () => {
    const calls = mockApi()
    renderPanel()
    await userEvent.type(await screen.findByLabelText(FIELD), 'k7qx2m9p{Enter}')
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(calls.lookups).toEqual(['K7QX2M9P'])
  })

  it('checking: busy, field read-only, no second lookup', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const calls = mockApi()
    server.use(
      http.get(`${API_BASE_URL}/auth/device-links/:code`, async ({ params }) => {
        calls.lookups.push(String(params.code))
        await gate
        return HttpResponse.json({ data: lookupData() })
      })
    )
    renderPanel()
    const field = await typeAndContinue()
    const button = screen.getByRole('button', { name: /Continue/ })
    await waitFor(() => expect(button).toHaveAttribute('aria-busy', 'true'))
    expect(button).toBeDisabled()
    expect(field).toHaveAttribute('readonly')
    await userEvent.type(field, '{Enter}')
    release()
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(calls.lookups).toEqual(['K7QX2M9P'])
  })

  it('wrong, expired or used code: back on the field with the code selected and the server text', async () => {
    const text = 'This code is not valid or has expired. Check the code in the app.'
    const calls = mockApi({ lookup: inTurn(notFound(text), () => HttpResponse.json({ data: lookupData() })) })
    renderPanel()
    await typeAndContinue()

    const error = await screen.findByRole('alert')
    expect(error).toHaveTextContent(text)
    const field = screen.getByLabelText(FIELD) as HTMLInputElement
    expect(field).toHaveValue('K7QX-2M9P')
    expect(field).toHaveFocus()
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 9])
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(field).toHaveAccessibleDescription(text)

    // Typing over the selected code clears the error; Continue tries again
    await userEvent.type(field, 'k7qx2m9p', { skipClick: true })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(calls.lookups).toEqual(['K7QX2M9P', 'K7QX2M9P'])
  })

  it('wrong code from a server that sends no text: the page text', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json(
          { message: 'Cannot GET', error: 'Not Found', statusCode: 404 },
          { status: 404 }
        ),
    })
    renderPanel()
    await typeAndContinue()
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This code is not valid or has expired. Check the code in the app.'
    )
  })

  it('a link whose code is wrong: an empty field with the error, the address cleaned', async () => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P&x=1')
    mockApi({ lookup: notFound('This code is not valid or has expired. Check the code in the app.') })
    renderPanel('K7QX-2M9P')
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This code is not valid or has expired. Check the code in the app.'
    )
    expect(screen.getByLabelText(FIELD)).toHaveValue('')
    expect(window.location.search).toBe('?x=1')
  })

  // A code from a link must never pass as typed: the field stays empty, so
  // nothing can be sent until the user enters the code
  it.each([
    ['with a letter the alphabet has not', 'K7QXO2M9P'],
    ['with a ninth character', 'K7QX2M9PA'],
    ['that is too short', 'K7QO-2M9P'],
  ])('a link whose code cannot be a code (%s): an empty field with a hint, no lookup', async (_name, code) => {
    window.history.replaceState(null, '', `/link-device?code=${code}`)
    const calls = mockApi()
    renderPanel(code)
    const field = await screen.findByLabelText(FIELD)
    // A hint, not an error: the user typed nothing yet
    const note = screen.getByText(TEXT.linkNoCode)
    expect(note).toHaveClass('text-muted-foreground')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(field).toHaveValue('')
    expect(field).toHaveAttribute('aria-invalid', 'false')
    expect(field).toHaveAccessibleDescription(TEXT.linkNoCode)
    expect(field).toHaveAttribute('placeholder', '')
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled()
    expect(calls.lookups).toEqual([])
    expect(window.location.search).toBe('')

    // An Enter that picks a keyboard suggestion keeps the hint, no error
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    expect(screen.getByText(TEXT.linkNoCode)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    // Typing removes the hint and shows no error
    await userEvent.type(field, 'k7', { skipClick: true })
    expect(screen.queryByText(TEXT.linkNoCode)).not.toBeInTheDocument()
    expect(field).toHaveAttribute('aria-invalid', 'false')
    // Enter on an incomplete code is the user's own error
    await userEvent.type(field, '{Enter}', { skipClick: true })
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Check the code. It has 8 letters and numbers.'
    )
    expect(calls.lookups).toEqual([])
  })

  it('too many tries (429) on a link code: an empty field, the code asked for when the user types it', async () => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P')
    const text = 'Too many wrong codes. Try again later.'
    const calls = mockApi({
      lookup: inTurn(
        () => HttpResponse.json({ error: text }, { status: 429 }),
        () => HttpResponse.json({ data: lookupData({ mustTypeCode: true }) })
      ),
    })
    renderPanel('K7QX-2M9P')
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    const field = screen.getByLabelText(FIELD)
    expect(field).toHaveValue('')
    await userEvent.type(field, '{Enter}', { skipClick: true })
    expect(calls.lookups).toEqual(['K7QX2M9P'])
    // Typed by the user: the code counts as typed and is sent with the approval
    await userEvent.type(field, 'k7qx2m9p{Enter}', { skipClick: true })
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(screen.queryByLabelText(TEXT.codeLabel)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, typedCode: 'K7QX2M9P' },
    ])
  })

  it('too many tries (429): the server text on the field, the code kept, Continue usable after an edit', async () => {
    const text = 'Too many wrong codes. Try again later.'
    const calls = mockApi({ lookup: () => HttpResponse.json({ error: text }, { status: 429 }) })
    renderPanel()
    const first = await typeAndContinue()
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
    // The field that opens with the error, not the one that was sent
    const field = screen.getByLabelText(FIELD)
    expect(field).not.toBe(first)
    expect(field).toHaveValue('K7QX-2M9P')
    // The code is selected: typing replaces it
    await userEvent.type(field, 'k7qx2m9p', { skipClick: true })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Continue' })
    expect(button).toBeEnabled()
    await userEvent.click(button)
    await waitFor(() => expect(calls.lookups).toHaveLength(2))
  })

  it('network error on the lookup: the text and a retry that repeats it', async () => {
    const calls = mockApi({
      lookup: inTurn(
        () => HttpResponse.error(),
        () => HttpResponse.json({ data: lookupData() })
      ),
    })
    renderPanel('K7QX-2M9P')
    expect(await screen.findByRole('heading', { name: TEXT.unreachableTitle })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(calls.lookups).toEqual(['K7QX2M9P', 'K7QX2M9P'])
  })

  it('network error on approve: an inline retry that sends the same approval', async () => {
    const calls = mockApi({
      approve: inTurn(
        () => HttpResponse.error(),
        () => HttpResponse.json({ data: { status: 'approved' } })
      ),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID },
      { action: 'reconnect', deviceId: DEVICE_ID },
    ])
  })

  it('network error on approve: another screen ends the retry', async () => {
    const calls = mockApi({
      approve: inTurn(
        () => HttpResponse.error(),
        () => HttpResponse.json({ data: { status: 'approved' } })
      ),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: TEXT.addNew }))
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID },
      { action: 'new', name: 'Google Pixel 8' },
    ])
  })

  it('keeps the choices off while an approval runs', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    mockApi({
      approve: async () => {
        await gate
        return HttpResponse.json({ data: { status: 'approved' } })
      },
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: TEXT.addNew })).toBeDisabled()
    )
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /Reconnect/ })).toBeDisabled()
    release()
    await screen.findByRole('heading', { name: TEXT.doneTitle })
  })

  it('network error on cancel: an inline retry that cancels', async () => {
    const calls = mockApi({
      deny: inTurn(
        () => HttpResponse.error(),
        () => HttpResponse.json({ data: { status: 'denied' } })
      ),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('heading', { name: TEXT.cancelledTitle })
    expect(calls.denials).toHaveLength(2)
  })

  it.each([
    ['expired', notFound(), TEXT.expiredTitle],
    ['approved in another tab', () => HttpResponse.json({ data: lookupData({ status: 'approved' }) }), TEXT.alreadyTitle],
    ['cancelled elsewhere', () => HttpResponse.json({ data: lookupData({ status: 'denied' }) }), TEXT.cancelledTitle],
  ])('approve answers 404 and the request was %s', async (_name, second, heading) => {
    mockApi({
      lookup: inTurn(() => HttpResponse.json({ data: lookupData() }), second),
      approve: notFound(),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
  })

  it('cancel answers 404: the request ended, with a way to a new code', async () => {
    mockApi({
      lookup: inTurn(() => HttpResponse.json({ data: lookupData() }), notFound()),
      deny: notFound(),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(await screen.findByRole('heading', { name: TEXT.expiredTitle })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Enter a new code' })).toBeInTheDocument()
  })

  it.each([
    ['cancelled', () => HttpResponse.json({ data: lookupData({ status: 'denied' }) }), TEXT.cancelledTitle],
    ['already approved', () => HttpResponse.json({ data: lookupData({ status: 'approved' }) }), TEXT.alreadyTitle],
  ])('%s: another code, or back to the dashboard', async (_name, lookup, heading) => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P')
    mockApi({ lookup })
    renderPanel('K7QX-2M9P')
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument()
    const back = screen.getByRole('link', { name: 'Back to dashboard' })
    expect(back).toHaveAttribute('href', '/dashboard')
    // The main button first, on every width
    const main = screen.getByRole('button', { name: 'Enter another code' })
    const row = main.parentElement as HTMLElement
    expect(row).toHaveClass('flex-col')
    expect(row.firstElementChild).toBe(main)
    expect(row).toContainElement(back)
    await userEvent.click(main)
    expect(screen.getByLabelText(FIELD)).toHaveValue('')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(window.location.search).toBe('')
  })

  it('settling after a 404: both buttons stay off until the check answers', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let lookups = 0
    mockApi({ approve: notFound() })
    server.use(
      http.get(`${API_BASE_URL}/auth/device-links/:code`, async () => {
        lookups += 1
        if (lookups === 1) return HttpResponse.json({ data: lookupData() })
        await gate
        return HttpResponse.json({ data: lookupData({ status: 'approved' }) })
      })
    )
    renderPanel('K7QX-2M9P')
    const connect = await screen.findByRole('button', { name: 'Reconnect' })
    await userEvent.click(connect)
    await waitFor(() => expect(lookups).toBe(2))
    expect(connect).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    release()
    expect(await screen.findByRole('heading', { name: TEXT.alreadyTitle })).toBeInTheDocument()
  })

  it.each([
    ['a lost connection', () => HttpResponse.error(), TEXT.unreachableTitle, TEXT.failed],
    [
      'too many tries',
      () => HttpResponse.json({ error: 'Too many wrong codes. Try again later.' }, { status: 429 }),
      TEXT.tooManyTitle,
      'Too many wrong codes. Try again later.',
    ],
  ])('settling fails with %s: its own state and a retry, not "Code expired"', async (_name, failure, title, text) => {
    const calls = mockApi({
      lookup: inTurn(
        () => HttpResponse.json({ data: lookupData() }),
        failure,
        () => HttpResponse.json({ data: lookupData({ status: 'denied' }) })
      ),
      approve: notFound(),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: TEXT.expiredTitle })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: TEXT.cancelledTitle })).toBeInTheDocument()
    expect(calls.lookups).toHaveLength(3)
  })

  it.each([
    ['still pending', () => HttpResponse.json({ data: lookupData({ status: 'pending' }) })],
    ['with no status', () => HttpResponse.json({ data: {} })],
    ['with an unknown status', () => HttpResponse.json({ data: lookupData({ status: 'other' as never }) })],
  ])('settling answers %s: a retry, not "Code expired"', async (_name, answer) => {
    const calls = mockApi({
      lookup: inTurn(
        () => HttpResponse.json({ data: lookupData() }),
        answer,
        () => HttpResponse.json({ data: lookupData({ status: 'approved' }) })
      ),
      approve: notFound(),
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByRole('heading', { name: TEXT.unreachableTitle })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: TEXT.expiredTitle })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: TEXT.alreadyTitle })).toBeInTheDocument()
    expect(calls.lookups).toHaveLength(3)
  })

  // Answers once the gate opens
  function gated(answer: () => Response) {
    let open = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    return {
      open,
      answer: async () => {
        await gate
        return answer()
      },
    }
  }

  it('time running out while the check after a 404 runs: the check decides', async () => {
    const check = gated(() => HttpResponse.json({ data: lookupData({ status: 'approved' }) }))
    let lookups = 0
    mockApi({ approve: notFound() })
    server.use(
      http.get(`${API_BASE_URL}/auth/device-links/:code`, () => {
        lookups += 1
        return lookups === 1
          ? HttpResponse.json({ data: lookupData({ secondsLeft: 1 }) })
          : check.answer()
      })
    )
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await waitFor(() => expect(lookups).toBe(2))
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(screen.queryByRole('heading', { name: TEXT.expiredTitle })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    check.open()
    expect(await screen.findByRole('heading', { name: TEXT.alreadyTitle })).toBeInTheDocument()
  })

  it('time running out while approve runs and then fails: "Code expired" once it answers', async () => {
    const approval = gated(() => HttpResponse.error())
    mockApi({
      lookup: () => HttpResponse.json({ data: lookupData({ secondsLeft: 1 }) }),
      approve: approval.answer,
    })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(screen.queryByRole('heading', { name: TEXT.expiredTitle })).not.toBeInTheDocument()
    approval.open()
    expect(await screen.findByRole('heading', { name: TEXT.expiredTitle })).toBeInTheDocument()
  })

  it('"Try again" shows the loading state and sends one lookup for a double press', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let lookups = 0
    mockApi()
    server.use(
      http.get(`${API_BASE_URL}/auth/device-links/:code`, async () => {
        lookups += 1
        if (lookups === 1) return HttpResponse.error()
        await gate
        return HttpResponse.json({ data: lookupData() })
      })
    )
    renderPanel()
    await typeAndContinue()
    const retry = await screen.findByRole('button', { name: 'Try again' })
    await userEvent.dblClick(retry)
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: TEXT.unreachableTitle })).not.toBeInTheDocument()
    release()
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(lookups).toBe(2)
  })

  it('done: "Go to dashboard" first, "Connect another device" as a text link', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByRole('heading', { name: TEXT.doneTitle })).toBeInTheDocument()
    const links = screen.getAllByRole('link')
    expect(links.map((link) => link.textContent)).toContain('Go to dashboard')
    expect(screen.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute('href', '/dashboard')
    expect(screen.queryByRole('link', { name: 'Back to dashboard' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: TEXT.returnToApp })).not.toBeInTheDocument()
    expect(loadPage).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Connect another device' }))
    expect(screen.getByLabelText(FIELD)).toHaveValue('')
  })

  it('done from the dashboard: the same two steps', async () => {
    window.sessionStorage.setItem(STORE_KEY, 'K7QX2M9P')
    mockApi()
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(screen.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute('href', '/dashboard')
    expect(screen.getByRole('button', { name: 'Connect another device' })).toBeInTheDocument()
  })
})

describe('a title and a short text per state', () => {
  it.each([
    [
      'cancelled',
      () => HttpResponse.json({ data: lookupData({ status: 'denied' }) }),
      'Request cancelled',
      'Nothing was changed.',
    ],
    [
      'already approved',
      () => HttpResponse.json({ data: lookupData({ status: 'approved' }) }),
      'Already approved',
      'This device is being connected. You can close this page.',
    ],
    [
      'network error',
      () => HttpResponse.error(),
      'Could not reach textbee',
      'Check your internet connection and try again.',
    ],
    [
      'server error with a text',
      () => HttpResponse.json({ error: 'The service is busy.' }, { status: 500 }),
      'Could not reach textbee',
      'The service is busy.',
    ],
  ])('%s', async (_name, lookup, title, text) => {
    mockApi({ lookup })
    renderPanel('K7QX-2M9P')
    const heading = await screen.findByRole('heading', { level: 1, name: title })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: TEXT.title })).not.toBeInTheDocument()
  })

  it('expired: "Code expired" and how to get a new code', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({ data: lookupData({ secondsLeft: 1 }) }),
    })
    renderPanel('K7QX-2M9P')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Code expired' }, { timeout: 3000 })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'Codes work for 10 minutes. Tap Sign in with textbee in the app to get a new one.'
      )
    ).toBeInTheDocument()
  })

  it('done: "Device approved" and what happens next', async () => {
    mockApi()
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Device approved' })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        'The device connects in a few seconds. If it does not, open the textbee app on the phone.'
      )
    ).toBeInTheDocument()
  })

  it('shows the server 404 text on the field as sent', async () => {
    const text = 'This code is not valid or has expired. Check the code in the app.'
    mockApi({ lookup: () => HttpResponse.json({ error: text }, { status: 404 }) })
    renderPanel()
    await userEvent.type(
      await screen.findByLabelText('Enter the code shown in the app'),
      'k7qx2m9p{Enter}'
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(text)
  })
})

describe('requests that never answer', () => {
  const FIELD = 'Enter the code shown in the app'
  const timedOut = () =>
    new AxiosError('timeout of 15000ms exceeded', 'ECONNABORTED')

  afterEach(() => vi.restoreAllMocks())

  it('gives every lookup, approval and cancel 15 seconds', async () => {
    const get = vi.spyOn(httpBrowserClient, 'get')
    const post = vi.spyOn(httpBrowserClient, 'post')
    mockApi({ approve: () => HttpResponse.json({}, { status: 404 }), deny: () => HttpResponse.json({}, { status: 404 }) })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    // The check after the 404 still says pending: not known how it ended
    await screen.findByRole('heading', { name: TEXT.unreachableTitle })
    // The first lookup, the approval and the check after its 404
    expect(get).toHaveBeenCalledTimes(2)
    for (const call of get.mock.calls) expect(call[1]).toMatchObject({ timeout: 15_000 })
    expect(post.mock.calls[0][2]).toMatchObject({ timeout: 15_000 })
  })

  it('gives a cancel 15 seconds', async () => {
    const post = vi.spyOn(httpBrowserClient, 'post')
    mockApi()
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await screen.findByRole('heading', { name: TEXT.cancelledTitle })
    expect(post.mock.calls[0][2]).toMatchObject({ timeout: 15_000 })
  })

  it('a lookup held before it is sent, as by the session lookup: "Could not reach textbee" after 15 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      mockApi()
      vi.spyOn(httpBrowserClient, 'get').mockReturnValueOnce(new Promise(() => {}))
      renderPanel('K7QX-2M9P')
      await act(() => vi.advanceTimersByTimeAsync(15_000))
      expect(await screen.findByRole('heading', { name: TEXT.unreachableTitle })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('a lookup from the field that times out: "Could not reach textbee", nothing left busy', async () => {
    mockApi()
    const get = vi.spyOn(httpBrowserClient, 'get')
    get.mockRejectedValueOnce(timedOut())
    renderPanel()
    await userEvent.type(await screen.findByLabelText(FIELD), 'k7qx2m9p{Enter}')
    expect(await screen.findByRole('heading', { name: TEXT.unreachableTitle })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
  })

  it('an approval that times out: the inline retry, both buttons on again', async () => {
    const calls = mockApi()
    const post = vi.spyOn(httpBrowserClient, 'post')
    post.mockRejectedValueOnce(timedOut())
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByText(TEXT.failed)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(calls.approvals).toHaveLength(1)
  })
})

describe('opened from the app', () => {
  const RETURN = 'intent://device-link/done#Intent;scheme=textbee;package=com.vernu.sms;end'

  it('sends the user back to the app once after the approval, with a button as the fallback', async () => {
    mockApi()
    renderWithProviders(
      <LinkDevicePanel addressCode='K7QX-2M9P' returnUrl={RETURN} sessionEmail='session@example.com' />
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(loadPage).toHaveBeenCalledTimes(1)
    expect(loadPage).toHaveBeenCalledWith(RETURN)
    expect(screen.getByRole('link', { name: TEXT.returnToApp })).toHaveAttribute('href', RETURN)
    expect(screen.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute('href', '/dashboard')
    expect(screen.queryByRole('button', { name: 'Connect another device' })).not.toBeInTheDocument()
  })

  it.each([
    ['cancelled', () => HttpResponse.json({ data: lookupData({ status: 'denied' }) }), TEXT.cancelledTitle],
    [
      'blocked',
      () =>
        HttpResponse.json({
          data: lookupData({ mode: 'blocked', options: [], suggested: null, message: 'This phone is connected to another textbee account.' }),
        }),
      TEXT.unknownPhoneTitle,
    ],
  ])('does not go back to the app for a request that is %s', async (_name, lookup, heading) => {
    mockApi({ lookup })
    renderWithProviders(
      <LinkDevicePanel addressCode='K7QX-2M9P' returnUrl={RETURN} sessionEmail='session@example.com' />
    )
    await screen.findByRole('heading', { name: heading })
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(loadPage).not.toHaveBeenCalled()
  })

  it('does not go back to the app when the user cancels', async () => {
    mockApi()
    renderWithProviders(
      <LinkDevicePanel addressCode='K7QX-2M9P' returnUrl={RETURN} sessionEmail='session@example.com' />
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await screen.findByRole('heading', { name: TEXT.cancelledTitle })
    expect(loadPage).not.toHaveBeenCalled()
  })

  it('does not go back to the app when the approval is refused or the code expired', async () => {
    mockApi({
      approve: () =>
        HttpResponse.json({ error: 'The code is not valid or has expired.' }, { status: 404 }),
      lookup: (() => {
        let count = 0
        return () =>
          ++count === 1
            ? HttpResponse.json({ data: lookupData() })
            : HttpResponse.json({ error: 'gone' }, { status: 404 })
      })(),
    })
    renderWithProviders(
      <LinkDevicePanel addressCode='K7QX-2M9P' returnUrl={RETURN} sessionEmail='session@example.com' />
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await screen.findByRole('heading', { name: TEXT.expiredTitle })
    expect(loadPage).not.toHaveBeenCalled()
  })

  it('does not go back to the app for an approval the limit refused', async () => {
    mockApi({
      approve: () =>
        HttpResponse.json({ error: 'Your plan allows 1 active device.', code: 'DEVICE_LIMIT' }, { status: 409 }),
    })
    renderWithProviders(
      <LinkDevicePanel addressCode='K7QX-2M9P' returnUrl={RETURN} sessionEmail='session@example.com' />
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    expect(await screen.findByText('Your plan allows 1 active device.')).toBeInTheDocument()
    expect(loadPage).not.toHaveBeenCalled()
  })

  it('does not go back to the app for a request approved in another tab', async () => {
    mockApi({ lookup: () => HttpResponse.json({ data: lookupData({ status: 'approved' }) }) })
    renderWithProviders(
      <LinkDevicePanel addressCode='K7QX-2M9P' returnUrl={RETURN} sessionEmail='session@example.com' />
    )
    await screen.findByRole('heading', { name: TEXT.alreadyTitle })
    expect(loadPage).not.toHaveBeenCalled()
  })
})

describe('reconnect from the Devices list', () => {
  it('asks whether it is the same phone when it looks different, and sends the asked device', async () => {
    const calls = mockApi({
      lookup: () => HttpResponse.json({ data: lookupData({ suggested: 'new' }) }),
    })
    renderWithProviders(
      <LinkDevicePanel
        addressCode='K7QX-2M9P'
        preferredDevice={OTHER_ID}
        sessionEmail='session@example.com'
      />
    )
    await screen.findByRole('heading', { name: 'Reconnect Shop phone?' })
    expect(screen.getByText(TEXT.differentPhone)).toBeInTheDocument()
    expect(screen.getByText(/That phone stops sending/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: TEXT.yesSame }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: OTHER_ID, device: OTHER_ID },
    ])
  })

  it('a different phone: adds it as a new device instead', async () => {
    const calls = mockApi({
      lookup: () => HttpResponse.json({ data: lookupData({ suggested: 'new' }) }),
    })
    renderWithProviders(
      <LinkDevicePanel
        addressCode='K7QX-2M9P'
        preferredDevice={OTHER_ID}
        sessionEmail='session@example.com'
      />
    )
    await userEvent.click(await screen.findByRole('button', { name: TEXT.addNew }))
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'new', name: 'Google Pixel 8', device: OTHER_ID },
    ])
  })

  it('drops the asked device on "Connect another device", from the state and the address', async () => {
    window.history.replaceState({}, '', `/link-device?device=${OTHER_ID}&from=web`)
    const urls: string[] = []
    const approvals: unknown[] = []
    server.use(
      http.get(`${API_BASE_URL}/auth/device-links/:code`, ({ request }) => {
        urls.push(new URL(request.url).search)
        return HttpResponse.json({ data: lookupData() })
      }),
      http.post(`${API_BASE_URL}/auth/device-links/:code/approve`, async ({ request }) => {
        approvals.push(await request.json())
        return HttpResponse.json({ data: { status: 'approved' } })
      })
    )
    window.sessionStorage.setItem(STORE_KEY, 'K7QX2M9P')
    renderWithProviders(
      <LinkDevicePanel preferredDevice={OTHER_ID} sessionEmail='session@example.com' />
    )
    await userEvent.click(await screen.findByRole('button', { name: TEXT.yesSame }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(approvals).toEqual([
      { action: 'reconnect', deviceId: OTHER_ID, typedCode: 'K7QX2M9P', device: OTHER_ID },
    ])

    await userEvent.click(screen.getByRole('button', { name: 'Connect another device' }))
    expect(window.location.search).toBe('?from=web')
    await userEvent.type(screen.getByLabelText('Enter the code shown in the app'), 'AAAABBBB')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(urls).toEqual([`?device=${OTHER_ID}`, ''])
    window.history.replaceState({}, '', '/')
  })

  it('asks the server to suggest the device in the lookup', async () => {
    const urls: string[] = []
    mockApi()
    server.use(
      http.get(`${API_BASE_URL}/auth/device-links/:code`, ({ request }) => {
        urls.push(new URL(request.url).search)
        return HttpResponse.json({ data: lookupData() })
      })
    )
    window.sessionStorage.setItem(STORE_KEY, 'K7QX2M9P')
    renderWithProviders(
      <LinkDevicePanel preferredDevice={OTHER_ID} sessionEmail='session@example.com' />
    )
    await screen.findByRole('button', { name: TEXT.yesSame })
    expect(urls).toEqual([`?device=${OTHER_ID}`])
  })

  it('sends no device without one', async () => {
    const urls: string[] = []
    mockApi()
    server.use(
      http.get(`${API_BASE_URL}/auth/device-links/:code`, ({ request }) => {
        urls.push(new URL(request.url).search)
        return HttpResponse.json({ data: lookupData() })
      })
    )
    renderPanel('K7QX-2M9P')
    await screen.findByRole('button', { name: 'Reconnect' })
    expect(urls).toEqual([''])
  })
})

describe('codes from links', () => {
  const LINK = 'https://app.textbee.dev/link-device?code=K7QX-2M9P'
  const mustType = () =>
    HttpResponse.json({ data: lookupData({ mustTypeCode: true, sameNetwork: false }) })

  it('counts a code from a link pasted in the code field as not typed, so the code is asked for', async () => {
    const calls = mockApi({ lookup: mustType })
    renderPanel()
    await userEvent.click(await screen.findByLabelText('Enter the code shown in the app'))
    await userEvent.paste(LINK)
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByLabelText(TEXT.codeLabel)).toBeInTheDocument()
    expect(calls.lookups).toEqual(['K7QX2M9P'])
  })

  it('refuses a link in the field for the typed code, and takes the code typed there', async () => {
    const calls = mockApi({ lookup: mustType })
    renderPanel('K7QX-2M9P')
    const field = await screen.findByLabelText(TEXT.codeLabel)
    await userEvent.click(field)
    await userEvent.paste(LINK)
    expect(field).toHaveValue('')
    expect(
      screen.getByText('Type the code that the app shows. A link does not work here.')
    ).toBeInTheDocument()

    expect(screen.getByRole('button', { name: 'Reconnect' })).toBeDisabled()
    expect(calls.approvals).toEqual([])

    await userEvent.type(field, 'k7qx2m9p')
    await userEvent.click(screen.getByRole('button', { name: 'Reconnect' }))
    await screen.findByText(TEXT.done)
    expect(calls.approvals).toEqual([
      { action: 'reconnect', deviceId: DEVICE_ID, typedCode: 'K7QX2M9P' },
    ])
  })

  it('removes the code from the address when the server asks for the typed code', async () => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P&x=1')
    mockApi({ lookup: mustType })
    renderPanel('K7QX-2M9P')
    await screen.findByLabelText(TEXT.codeLabel)
    expect(window.location.search).toBe('?x=1')
  })

  it('keeps the code in the address when no typed code is asked for', async () => {
    window.history.replaceState(null, '', '/link-device?code=K7QX-2M9P')
    mockApi()
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(window.location.search).toBe('?code=K7QX-2M9P')
  })
})

describe('names sent by a device', () => {
  it('isolates the direction of the phone name, device names and models', async () => {
    mockApi({
      lookup: () =>
        HttpResponse.json({
          data: lookupData({ suggested: 'new', strongSameNetwork: false }),
        }),
    })
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: TEXT.unknownPhoneTitle })
    const phoneLine = screen.getByText(TEXT.sentName).parentElement
    expect(phoneLine?.querySelector('bdi')).toHaveTextContent('Google Pixel 8')
    await openOptions()
    await userEvent.click(screen.getByRole('button', { name: /^Replace another device/ }))
    expect(screen.getByText('Shop phone', { selector: 'bdi' })).toBeInTheDocument()
    expect(screen.getByText('samsung SM-A346E', { selector: 'bdi' })).toBeInTheDocument()
  })
})

describe('browser model', () => {
  const setReader = (getHighEntropyValues: () => Promise<unknown>) =>
    Object.defineProperty(navigator, 'userAgentData', {
      configurable: true,
      value: { getHighEntropyValues },
    })
  const queryOf = (url: string) => new URL(url).searchParams

  afterEach(() => {
    delete (navigator as Navigator & { userAgentData?: unknown }).userAgentData
  })

  const approveDefault = async (calls: Calls) => {
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await screen.findByRole('heading', { name: TEXT.doneTitle })
    expect(calls.lookupUrls).toHaveLength(1)
    expect(calls.approvals).toHaveLength(1)
  }

  it('sends the model and platform with the lookup and the approval when the browser reports them', async () => {
    const read = vi.fn().mockResolvedValue({ model: ' Pixel 8 ', platform: 'Android' })
    setReader(read)
    const calls = mockApi()
    await approveDefault(calls)
    expect(read).toHaveBeenCalledWith(['model', 'platform'])
    const query = queryOf(calls.lookupUrls[0])
    expect(query.get('browserModel')).toBe('Pixel 8')
    expect(query.get('browserPlatform')).toBe('Android')
    expect(calls.approvals[0]).toMatchObject({
      browserModel: 'Pixel 8',
      browserPlatform: 'Android',
    })
  })

  it('sends only the platform when the model is empty', async () => {
    setReader(vi.fn().mockResolvedValue({ model: '', platform: 'Windows' }))
    const calls = mockApi()
    await approveDefault(calls)
    const query = queryOf(calls.lookupUrls[0])
    expect(query.has('browserModel')).toBe(false)
    expect(query.get('browserPlatform')).toBe('Windows')
    expect(calls.approvals[0]).not.toHaveProperty('browserModel')
  })

  it.each([
    ['absent', () => {}],
    ['failing', () => setReader(() => Promise.reject(new Error('blocked')))],
    [
      'throwing',
      () =>
        setReader(() => {
          throw new Error('blocked')
        }),
    ],
  ])('sends neither field when the browser reader is %s', async (_, setup) => {
    setup()
    const calls = mockApi()
    await approveDefault(calls)
    const query = queryOf(calls.lookupUrls[0])
    expect(query.has('browserModel')).toBe(false)
    expect(query.has('browserPlatform')).toBe(false)
    expect(calls.approvals[0]).not.toHaveProperty('browserModel')
    expect(calls.approvals[0]).not.toHaveProperty('browserPlatform')
  })

  it('sends the model with the check after an approval that found the request gone', async () => {
    setReader(vi.fn().mockResolvedValue({ model: 'Pixel 8', platform: 'Android' }))
    const calls = mockApi({ approve: () => HttpResponse.json({}, { status: 404 }) })
    renderPanel('K7QX-2M9P')
    await userEvent.click(await screen.findByRole('button', { name: 'Reconnect' }))
    await screen.findByRole('heading', { name: TEXT.unreachableTitle })
    expect(calls.lookupUrls).toHaveLength(2)
    const query = queryOf(calls.lookupUrls[1])
    expect(query.get('browserModel')).toBe('Pixel 8')
    expect(query.get('browserPlatform')).toBe('Android')
  })

  it('does not hold the lookup for a reader that never answers', async () => {
    setReader(() => new Promise(() => {}))
    const calls = mockApi()
    renderPanel('K7QX-2M9P')
    await screen.findByRole('heading', { name: 'Welcome back, Pixel 8' })
    expect(queryOf(calls.lookupUrls[0]).has('browserModel')).toBe(false)
  })
})
