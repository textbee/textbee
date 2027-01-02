import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

const nav = vi.hoisted(() => ({ pathname: '/login', search: '' }))
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}))
vi.mock('@/components/shared/footer', () => ({
  default: () => <footer>footer links</footer>,
}))

describe('AuthFooter', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  async function show(pathname: string, search: string) {
    nav.pathname = pathname
    nav.search = search
    const { default: AuthFooter } = await import('./auth-footer')
    return render(<AuthFooter />)
  }

  it('shows the footer on a normal login page', async () => {
    await show('/login', '')
    expect(screen.getByText('footer links')).toBeTruthy()
  })

  it('shows the footer when the redirect goes elsewhere', async () => {
    await show('/register', 'redirect=%2Fdashboard')
    expect(screen.getByText('footer links')).toBeTruthy()
  })

  it('hides the footer on login opened from the link page', async () => {
    await show('/login', 'redirect=%2Flink-device%3Ffrom%3Dapp')
    expect(screen.queryByText('footer links')).toBeNull()
  })

  it('hides the footer on register opened from the link page', async () => {
    await show('/register', 'redirect=%2Flink-device')
    expect(screen.queryByText('footer links')).toBeNull()
  })

  it('keeps the footer hidden on a later page of the same document', async () => {
    await show('/login', 'redirect=%2Flink-device')
    const { default: AuthFooter } = await import('./auth-footer')
    nav.pathname = '/verify-email'
    nav.search = 'verificationEmailSent=true'
    render(<AuthFooter />)
    expect(screen.queryByText('footer links')).toBeNull()
  })
})
