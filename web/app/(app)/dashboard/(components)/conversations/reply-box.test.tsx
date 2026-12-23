import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Device } from '@/lib/api'
import { TestProviders } from '@/test/render'
import { mockDevices } from '@/test/fixtures'
import ReplyBox from './reply-box'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const renderBox = (ready: boolean, over: Partial<Device> = {}) =>
  render(
    <ReplyBox
      address='+15555550123'
      devices={mockDevices.map((d) => ({ ...d, ...over })) as unknown as Device[]}
      defaults={{ deviceId: 'device_1' }}
      ready={ready}
      onSent={() => {}}
    />,
    { wrapper: TestProviders }
  )

describe('ReplyBox', () => {
  it('keeps Send off until the thread has loaded', async () => {
    renderBox(false)
    await userEvent.type(screen.getByPlaceholderText('Type a reply'), 'Hi')
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true)
    // No device warning while the default device is still unknown
    expect(screen.queryByText(/No device can send/)).toBeNull()
  })

  it('turns Send on once the thread has loaded', async () => {
    renderBox(true)
    await userEvent.type(screen.getByPlaceholderText('Type a reply'), 'Hi')
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', false)
  })

  it('says that a device without push sends later, and nothing for a push device', () => {
    const { unmount } = renderBox(true, { deliveryMode: 'poll', appVersionCode: 27 })
    expect(screen.getByText(/checks for messages often, about every minute/)).toBeInTheDocument()
    unmount()
    renderBox(true, { deliveryMode: 'push' })
    expect(screen.queryByText(/checks for messages/)).toBeNull()
  })
})
