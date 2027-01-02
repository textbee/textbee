import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { ApiEndpoints } from '@/config/api'
import type { Device } from '@/lib/api'
import { API_BASE_URL } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { TestProviders } from '@/test/render'
import ConversationThread from './conversation-thread'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const CONTACT = '+15555550142'
const OFFICE = {
  _id: 'a',
  name: 'Office phone',
  brand: 'samsung',
  model: 'SM-A515F',
  enabled: true,
} as Device
const DESK = {
  _id: 'b',
  name: 'Front desk',
  brand: 'google',
  model: 'Pixel 8',
  enabled: true,
} as Device
const REMOVED = { _id: 'c', name: 'Old phone', brand: 'motorola', model: 'moto g54' } as Device

const received = (id: string, minute: number, device?: Device) => {
  const at = new Date(2026, 8, 1, 12, minute).toISOString()
  return {
    _id: id,
    type: 'RECEIVED',
    sender: CONTACT,
    message: `Text ${id}`,
    receivedAt: at,
    createdAt: at,
    device,
  }
}

const renderThread = async (
  oldestFirst: ReturnType<typeof received>[],
  devices: Device[]
) => {
  server.use(
    http.get(`${API_BASE_URL}${ApiEndpoints.gateway.getMessages()}`, () =>
      HttpResponse.json({
        data: [...oldestFirst].reverse(),
        meta: { nextCursor: null, hasMore: false },
      })
    )
  )
  render(<ConversationThread contact={CONTACT} devices={devices} onBack={() => {}} />, {
    wrapper: TestProviders,
  })
  await screen.findByText(`Text ${oldestFirst[0]._id}`)
  const day = screen.getByRole('heading', { level: 4 })
  return { day, section: within(day.closest('section') as HTMLElement) }
}

describe('ConversationThread device labels', () => {
  beforeEach(() => {
    server.use(
      http.post(
        `${API_BASE_URL}${ApiEndpoints.gateway.markConversationRead()}`,
        () => new HttpResponse(null, { status: 204 })
      )
    )
  })

  it('shows the device on the day heading and where it changes', async () => {
    const { day, section } = await renderThread(
      [received('1', 0, OFFICE), received('2', 1, OFFICE), received('3', 2, DESK)],
      [OFFICE, DESK]
    )
    expect(day).toHaveTextContent('1 Sep 2026 · Device: Office phone')
    expect(section.getAllByText(/Office phone/)).toHaveLength(1)

    const switched = section.getByText(/Front desk/)
    expect(switched).toHaveTextContent('Device: Front desk')
    expect(switched).toHaveAttribute('title', 'Front desk (google Pixel 8)')
    // Between the last message on the old device and the first on the new one
    const follows = Node.DOCUMENT_POSITION_FOLLOWING
    expect(section.getByText('Text 2').compareDocumentPosition(switched) & follows).toBeTruthy()
    expect(switched.compareDocumentPosition(section.getByText('Text 3')) & follows).toBeTruthy()
  })

  it('shows no device with one device on the account', async () => {
    const { day, section } = await renderThread([received('1', 0, OFFICE)], [OFFICE])
    expect(day.textContent).toBe('1 Sep 2026')
    expect(section.queryByText(/Device:/)).toBeNull()
  })

  it('names a removed device from the message', async () => {
    const { day } = await renderThread([received('1', 0, REMOVED)], [OFFICE, DESK])
    expect(day).toHaveTextContent('1 Sep 2026 · Device: Old phone')
  })

  it('leaves no stray dot when the message has no device', async () => {
    const { day, section } = await renderThread([received('1', 0)], [OFFICE, DESK])
    expect(day.textContent).toBe('1 Sep 2026')
    expect(section.queryByText(/Device:/)).toBeNull()
  })
})
