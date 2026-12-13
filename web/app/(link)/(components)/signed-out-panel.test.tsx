import { describe, expect, it, vi } from 'vitest'
import { act, render, screen } from '@/test/render'
import { renderToString } from 'react-dom/server'
import { hydrateRoot } from 'react-dom/client'
import SignedOutPanel from './signed-out-panel'

const TITLE = 'Log in or create a free account to connect this device'
const FRAMED = 'Open this page in its own browser tab to connect a device.'
const cardFor = (forDevice: boolean, returnTo: string, clearTypedCode = true) => (
  <SignedOutPanel
    title={TITLE}
    returnTo={returnTo}
    framedText={FRAMED}
    clearTypedCode={clearTypedCode}
    forDevice={forDevice}
  />
)

describe.each([
  ['the device link page', true],
  ['the app link page', false],
])('%s while signed out', (_, forDevice) => {
  const panelFor = (returnTo: string, clearTypedCode?: boolean) =>
    cardFor(forDevice, returnTo, clearTypedCode)

  it('has the width of its page', () => {
    const { container } = render(panelFor('/link-device'))
    const look = (container.firstElementChild as HTMLElement).className
    expect(look).toContain(forDevice ? 'max-w-[440px]' : 'max-w-[560px]')
  })

  it('offers login and sign-up, both returning to the page', () => {
    window.sessionStorage.setItem('textbee.linkDevice.typedCode', 'K7QX2M9P')
    render(panelFor('/link-device?code=K7QX-2M9P'))

    expect(
      screen.getByRole('heading', {
        name: 'Log in or create a free account to connect this device',
      })
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/login?redirect=%2Flink-device%3Fcode%3DK7QX-2M9P'
    )
    expect(screen.getByRole('link', { name: 'Create account' })).toHaveAttribute(
      'href',
      '/register?redirect=%2Flink-device%3Fcode%3DK7QX-2M9P'
    )
    // The stored code is removed on every load
    expect(window.sessionStorage.getItem('textbee.linkDevice.typedCode')).toBeNull()
  })

  it('keeps a stored code when the page does not clear it', () => {
    window.sessionStorage.setItem('textbee.linkDevice.typedCode', 'K7QX2M9P')
    render(panelFor('/connect-app?id=q3Jx0sV8n2LwYbE5aT7cKw', false))
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/login?redirect=%2Fconnect-app%3Fid%3Dq3Jx0sV8n2LwYbE5aT7cKw'
    )
    expect(window.sessionStorage.getItem('textbee.linkDevice.typedCode')).toBe('K7QX2M9P')
    window.sessionStorage.clear()
  })

  it('shows only a short text inside a frame', async () => {
    const top = vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    try {
      render(panelFor('/link-device'))
      expect(
        await screen.findByText(
          'Open this page in its own browser tab to connect a device.'
        )
      ).toBeInTheDocument()
      expect(screen.queryByRole('link')).not.toBeInTheDocument()
    } finally {
      top.mockRestore()
    }
  })

  it('renders the buttons on the server, so the page works before scripts run, and removes them in a frame', async () => {
    const panel = panelFor('/link-device')
    const html = renderToString(panel)
    expect(html).toContain('Log in or create a free account to connect this device')
    expect(html).toContain('href="/login?redirect=%2Flink-device"')
    expect(html).toContain('href="/register?redirect=%2Flink-device"')

    for (const inFrame of [true, false]) {
      const container = document.createElement('div')
      container.innerHTML = html
      document.body.appendChild(container)
      const top = inFrame
        ? vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
        : null
      try {
        let root: ReturnType<typeof hydrateRoot> | undefined
        await act(async () => {
          root = hydrateRoot(container, panel)
        })
        if (inFrame) {
          expect(container).toHaveTextContent(
            'Open this page in its own browser tab to connect a device.'
          )
          expect(container.querySelector('a')).toBeNull()
        } else {
          expect(container.querySelectorAll('a')).toHaveLength(2)
        }
        act(() => root?.unmount())
      } finally {
        top?.mockRestore()
        container.remove()
      }
    }
  })
})
