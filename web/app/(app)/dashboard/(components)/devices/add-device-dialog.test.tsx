import { createRef } from 'react'
import { act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { delay, http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { API_BASE_URL, mockUser } from '@/test/fixtures'
import { queryKeys } from '@/lib/api/query-keys'
import { QueryClient } from '@tanstack/react-query'
import {
  fireEvent,
  makeTestQueryClient,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
} from '@/test/render'
import AddDeviceDialog, { type AddDeviceHandle } from './add-device-dialog'

const openLinkPage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/device-link', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/device-link')>()),
  openLinkPage,
}))

const SETTINGS_URL = `${API_BASE_URL}/auth/device-link-settings`
const SETTINGS_KEY = queryKeys.deviceLinkSettings(mockUser.id)
const TAB_KEY = 'textbee.addDevice.tab'
const CODE_KEY = 'textbee.linkDevice.typedCode'
// The dialog as it was before phone sign-in, captured from that version
const TODAY = './__snapshots__/add-device-dialog-api-key-flow.html'

// The markup with sorted attributes and generated ids masked, so only what
// is shown and announced is compared
function normalize(element: Element): string {
  const tag = element.tagName.toLowerCase()
  const attributes = Array.from(element.attributes)
    .map(({ name, value }) =>
      /^(id|aria-labelledby|aria-describedby|aria-controls)$/.test(name)
        ? `${name}="x"`
        : `${name}="${value}"`
    )
    .sort()
    .join(' ')
  const children = Array.from(element.childNodes)
    .map((node) =>
      node.nodeType === Node.ELEMENT_NODE
        ? normalize(node as Element)
        : (node.textContent ?? '')
    )
    .join('')
  return `<${tag}${attributes ? ` ${attributes}` : ''}>${children}</${tag}>\n`
}

function settings(body: Record<string, unknown>) {
  server.use(http.get(SETTINGS_URL, () => HttpResponse.json({ data: body })))
}

// Any key made by the dashboard would go through this route
function watchKeyCreation() {
  const made: number[] = []
  server.use(
    http.post(`${API_BASE_URL}/auth/api-keys`, () => {
      made.push(1)
      return HttpResponse.json({ data: 'tb_new' })
    })
  )
  return made
}

type Mounted = { ref: React.RefObject<AddDeviceHandle | null>; client: QueryClient }

// Mounts the dialog like the dashboard does; with settle, waits until the
// settings call has an answer or has failed
async function mount({ settle = true } = {}): Promise<Mounted> {
  const ref = createRef<AddDeviceHandle>()
  const client = makeTestQueryClient()
  renderWithProviders(<AddDeviceDialog ref={ref} />, { queryClient: client })
  if (settle) {
    await waitFor(
      () =>
        expect(
          client.getQueryState(SETTINGS_KEY)?.status
        ).not.toBe('pending'),
      { timeout: 5000 }
    )
  }
  return { ref, client }
}

// The dialog right after it opens, before any later answer can arrive
function openNow({ ref }: Mounted) {
  act(() => ref.current?.open())
  return screen.getByRole('dialog')
}

async function closeDialog() {
  await userEvent.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  )
}

async function openDialog() {
  return openNow(await mount())
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  openLinkPage.mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('add-device dialog while phone sign-in is off', () => {
  const offCases: Array<[string, () => void]> = [
    ['the settings route does not exist', () => undefined],
    ['the settings route says enabled: false', () => settings({ enabled: false, defaultTab: 'code' })],
  ]

  it.each(offCases)('is the dialog of today when %s', async (_name, setup) => {
    setup()
    const made = watchKeyCreation()
    const getItem = vi.spyOn(Storage.prototype, 'getItem')
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem')

    const dialog = openNow(await mount())
    await expect(normalize(dialog)).toMatchFileSnapshot(TODAY)
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    expect(screen.queryByText('Loading...')).not.toBeInTheDocument()
    expect(made).toEqual([])
    // The stored tab is neither read nor changed
    expect(getItem).not.toHaveBeenCalledWith(TAB_KEY)
    expect(setItem).not.toHaveBeenCalledWith(TAB_KEY, expect.anything())
    expect(removeItem).not.toHaveBeenCalledWith(TAB_KEY)
  })

  it('asks again when it opens, so sign-in turned on later shows without a refresh', async () => {
    settings({ enabled: false, defaultTab: 'code' })
    const mounted = await mount()
    settings({ enabled: true, defaultTab: 'code' })
    openNow(mounted)
    await waitFor(() =>
      expect(mounted.client.getQueryData(SETTINGS_KEY)).toMatchObject({ enabled: true })
    )
    // The open dialog does not change
    expect(screen.queryByRole('tablist')).not.toBeInTheDocument()
    await closeDialog()
    openNow(mounted)
    expect(screen.getByRole('tab', { name: 'Enter code' })).toBeInTheDocument()
  })

  it('still leads to key generation with Continue', async () => {
    await openDialog()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(
      await screen.findByRole('heading', { name: 'Create new API Key' })
    ).toBeInTheDocument()
  })
})

describe('add-device dialog while no answer is there', () => {
  const codeTab = () => screen.getByRole('tab', { name: 'Enter code' })
  const keyTab = () => screen.getByRole('tab', { name: 'QR code or API key' })
  const target = { id: '665f1c2ab3d4e5f6a7b8c9d0', name: 'Shop phone' }

  // Answers only when the test says so
  function heldAnswer(body: Record<string, unknown>) {
    let release = () => {}
    const held = new Promise<void>((resolve) => (release = resolve))
    server.use(
      http.get(SETTINGS_URL, async () => {
        await held
        return HttpResponse.json({ data: body })
      })
    )
    return () => release()
  }

  it('opens with both tabs at once, and a late answer keeps the tab and the typed code', async () => {
    const release = heldAnswer({ enabled: true, defaultTab: 'key' })
    const mounted = await mount({ settle: false })
    openNow(mounted)
    expect(codeTab()).toHaveAttribute('aria-selected', 'true')
    const field = screen.getByLabelText('Enter the code the app shows')
    await userEvent.type(field, 'k7qx2')

    release()
    await waitFor(() =>
      expect(mounted.client.getQueryData(SETTINGS_KEY)).toMatchObject({ defaultTab: 'key' })
    )
    expect(codeTab()).toHaveAttribute('aria-selected', 'true')
    // Found again, so a field that was replaced by an empty one fails the test
    expect(screen.getByLabelText('Enter the code the app shows')).toHaveValue('K7QX-2')

    // The next opening uses the answer
    await closeDialog()
    openNow(mounted)
    expect(keyTab()).toHaveAttribute('aria-selected', 'true')
  })

  it('keeps an open dialog when the late answer says off', async () => {
    const release = heldAnswer({ enabled: false })
    const mounted = await mount({ settle: false })
    openNow(mounted)
    release()
    await waitFor(() =>
      expect(mounted.client.getQueryData(SETTINGS_KEY)).toEqual({ enabled: false })
    )
    expect(codeTab()).toBeInTheDocument()
  })

  it('opens with both tabs after a failed request and asks once more for the next opening', async () => {
    let asked = 0
    server.use(
      http.get(SETTINGS_URL, () => {
        asked++
        return asked === 1
          ? HttpResponse.json({ error: 'down' }, { status: 500 })
          : HttpResponse.json({ data: { enabled: true, defaultTab: 'key' } })
      })
    )
    const mounted = await mount()
    openNow(mounted)
    expect(codeTab()).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(asked).toBe(2))
    await waitFor(() =>
      expect(mounted.client.getQueryData(SETTINGS_KEY)).toMatchObject({ enabled: true })
    )
    await closeDialog()
    openNow(mounted)
    expect(keyTab()).toHaveAttribute('aria-selected', 'true')
    // An answer that says on is not asked for again
    expect(mounted.client.getQueryState(SETTINGS_KEY)?.fetchStatus).toBe('idle')
    expect(asked).toBe(2)
  })

  it('opens with both tabs after no answer within 3 seconds', async () => {
    server.use(
      http.get(SETTINGS_URL, async () => {
        await delay(10_000)
        return HttpResponse.json({ data: { enabled: false } })
      })
    )
    const mounted = await mount()
    expect(mounted.client.getQueryState(SETTINGS_KEY)?.status).toBe('error')
    openNow(mounted)
    expect(codeTab()).toBeInTheDocument()
  }, 10_000)

  it('opens on the stored tab and neither changes nor deletes it', async () => {
    const stored = JSON.stringify({ tab: 'key', defaultTab: 'key' })
    window.localStorage.setItem(TAB_KEY, stored)
    heldAnswer({ enabled: true, defaultTab: 'code' })
    openNow(await mount({ settle: false }))
    expect(keyTab()).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(codeTab())
    expect(codeTab()).toHaveAttribute('aria-selected', 'true')
    expect(window.localStorage.getItem(TAB_KEY)).toBe(stored)
  })

  it('reconnects the named device on the code tab', async () => {
    window.localStorage.setItem(TAB_KEY, JSON.stringify({ tab: 'key', defaultTab: 'key' }))
    heldAnswer({ enabled: true, defaultTab: 'key' })
    const mounted = await mount({ settle: false })
    act(() => mounted.ref.current?.open(target))
    expect(screen.getByRole('dialog')).toHaveTextContent('Reconnect Shop phone')
    await userEvent.type(screen.getByLabelText('Enter the code the app shows'), 'k7qx2m9p{Enter}')
    expect(openLinkPage).toHaveBeenCalledWith(target.id)
  })
})

describe('add-device dialog while phone sign-in is on', () => {
  it('opens on the code tab and hands a valid code to the link page', async () => {
    settings({ enabled: true, defaultTab: 'code' })
    const made = watchKeyCreation()
    await openDialog()

    const codeTab = await screen.findByRole('tab', { name: 'Enter code' })
    expect(codeTab).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.getByText(
        'Only use a code from a phone you have with you. Never enter a code that someone sent you.'
      )
    ).toBeInTheDocument()

    expect(
      screen.getByRole('link', { name: 'textbee.dev/download' })
    ).toHaveAttribute('href', 'https://textbee.dev/download')
    const field = screen.getByLabelText('Enter the code the app shows')
    // The shape of a code, never one that reads as filled in
    expect(field).toHaveAttribute('placeholder', 'XXXX-XXXX')
    // The same field as on the link page
    expect(field).toHaveClass('font-mono', 'text-center', 'tracking-[0.2em]')
    const continueButton = screen.getByRole('button', { name: 'Continue' })
    await userEvent.type(field, 'abc')
    expect(field).toHaveValue('ABC')
    expect(continueButton).toBeDisabled()
    // Enter on the download link is not a submit of the code
    fireEvent.keyDown(screen.getByRole('link', { name: 'textbee.dev/download' }), { key: 'Enter' })
    expect(
      screen.queryByText('Check the code. It has 8 letters and numbers.')
    ).not.toBeInTheDocument()
    // An Enter that picks a keyboard suggestion shows no error
    fireEvent.keyDown(field, { key: 'Enter', isComposing: true })
    expect(
      screen.queryByText('Check the code. It has 8 letters and numbers.')
    ).not.toBeInTheDocument()
    await userEvent.type(field, '{Enter}')
    expect(
      screen.getByText('Check the code. It has 8 letters and numbers.')
    ).toBeInTheDocument()
    expect(openLinkPage).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem(CODE_KEY)).toBeNull()

    await userEvent.clear(field)
    // A pasted link is refused: the code is stored as typed
    await userEvent.paste('https://app.textbee.dev/link-device?code=k7qx-2m9p')
    expect(field).toHaveValue('')
    expect(
      screen.getByText('Type the code that the app shows. A link does not work here.')
    ).toBeInTheDocument()
    expect(continueButton).toBeDisabled()
    expect(window.sessionStorage.getItem(CODE_KEY)).toBeNull()

    // A pasted code is taken
    await userEvent.paste('k7qx-2m9p')
    expect(field).toHaveValue('K7QX-2M9P')
    expect(continueButton).toBeEnabled()
    await userEvent.type(field, '{Enter}')
    expect(window.sessionStorage.getItem(CODE_KEY)).toBe('K7QX2M9P')
    expect(openLinkPage).toHaveBeenCalledTimes(1)
    // No second hand-off while the page loads
    await userEvent.click(continueButton)
    expect(openLinkPage).toHaveBeenCalledTimes(1)
    expect(made).toEqual([])
  })

  it('works again when the browser brings the page back from its cache', async () => {
    settings({ enabled: true, defaultTab: 'code' })
    await openDialog()
    const field = await screen.findByLabelText('Enter the code the app shows')
    await userEvent.type(field, 'k7qx2m9p{Enter}')
    expect(openLinkPage).toHaveBeenCalledTimes(1)
    expect(field).toHaveAttribute('readonly')

    // A page shown again without a reload keeps nothing busy
    act(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    })
    expect(field).not.toHaveAttribute('readonly')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(openLinkPage).toHaveBeenCalledTimes(2)
  })

  it('takes an answer without defaultTab as the code tab', async () => {
    settings({ enabled: true })
    await openDialog()
    expect(
      await screen.findByRole('tab', { name: 'Enter code' })
    ).toHaveAttribute('aria-selected', 'true')
  })

  it('opens on the key tab with the update note when the server says so', async () => {
    settings({ enabled: true, defaultTab: 'key' })
    await openDialog()

    expect(
      await screen.findByRole('tab', { name: 'QR code or API key' })
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.getByText(/New: connect a device without an API key/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Get the latest app' })
    ).toHaveAttribute('href', 'https://textbee.dev/download')
    // Today's content is there unchanged
    expect(screen.getByText(/allow the SMS permission/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Full guide/ })).toBeInTheDocument()
  })

  it('remembers a tab picked by hand while the server choice stays the same', async () => {
    settings({ enabled: true, defaultTab: 'code' })
    const mounted = await mount()
    openNow(mounted)
    await userEvent.click(
      screen.getByRole('button', { name: 'Use QR code or API key' })
    )
    expect(
      screen.getByRole('tab', { name: 'QR code or API key' })
    ).toHaveAttribute('aria-selected', 'true')
    expect(JSON.parse(window.localStorage.getItem(TAB_KEY) ?? '{}')).toEqual({
      tab: 'key',
      defaultTab: 'code',
    })

    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    openNow(mounted)
    expect(
      screen.getByRole('tab', { name: 'QR code or API key' })
    ).toHaveAttribute('aria-selected', 'true')
  })

  it('drops the stored tab when the server choice changes', async () => {
    window.localStorage.setItem(
      TAB_KEY,
      JSON.stringify({ tab: 'key', defaultTab: 'key' })
    )
    settings({ enabled: true, defaultTab: 'code' })
    await openDialog()

    expect(
      await screen.findByRole('tab', { name: 'Enter code' })
    ).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(window.localStorage.getItem(TAB_KEY)).toBeNull())
  })

  it('ignores a stored value it cannot read', async () => {
    window.localStorage.setItem(TAB_KEY, 'not json')
    settings({ enabled: true, defaultTab: 'key' })
    await openDialog()
    expect(
      await screen.findByRole('tab', { name: 'QR code or API key' })
    ).toHaveAttribute('aria-selected', 'true')
  })

  it('switches tabs with the links in each tab and stores the choice', async () => {
    settings({ enabled: true, defaultTab: 'key' })
    await openDialog()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Enter code' })
    )
    expect(screen.getByRole('tab', { name: 'Enter code' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    expect(JSON.parse(window.localStorage.getItem(TAB_KEY) ?? '{}')).toEqual({
      tab: 'code',
      defaultTab: 'key',
    })
  })
})

describe('add-device dialog as a reconnect', () => {
  const target = { id: '665f1c2ab3d4e5f6a7b8c9d0', name: 'Shop phone' }

  it('opens on the code tab with the reconnect step and hands the device to the link page', async () => {
    settings({ enabled: true, defaultTab: 'key' })
    const mounted = await mount()
    act(() => mounted.ref.current?.open(target))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Reconnect Shop phone')
    expect(screen.getByRole('tab', { name: 'Enter code' })).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.getByText('Open the textbee app on Shop phone')
    ).toBeInTheDocument()
    expect(dialog).toHaveTextContent('Tap Reconnect, or Sign in with textbee')
    expect(screen.queryByText(/Install the app/)).not.toBeInTheDocument()

    const field = screen.getByLabelText('Enter the code the app shows')
    await userEvent.type(field, 'k7qx2m9p{Enter}')
    expect(window.sessionStorage.getItem(CODE_KEY)).toBe('K7QX2M9P')
    expect(openLinkPage).toHaveBeenCalledWith(target.id)
    // The reconnect does not change the tab the dialog remembers
    expect(window.localStorage.getItem(TAB_KEY)).toBeNull()
  })

  it('opens as a plain add-device dialog again after a reconnect', async () => {
    settings({ enabled: true, defaultTab: 'code' })
    const mounted = await mount()
    act(() => mounted.ref.current?.open(target))
    await userEvent.keyboard('{Escape}')
    act(() => mounted.ref.current?.open())
    expect(screen.getByRole('dialog')).toHaveTextContent('Add a device')
    expect(screen.getByText(/Install the app/)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Enter the code the app shows'), 'k7qx2m9p{Enter}')
    expect(openLinkPage).toHaveBeenCalledWith(undefined)
  })
})
