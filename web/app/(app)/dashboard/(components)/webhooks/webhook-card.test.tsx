import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders, screen, userEvent } from '@/test/render'
import { WebhookCard } from './webhook-card'
import { useForm } from 'react-hook-form'
import { Form } from '@/components/ui/form'
import {
  WebhookDeviceField,
  deviceSelectionLabel,
} from './webhook-device-field'
import type { Device } from '@/lib/api'

const useDevices = vi.fn()

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  useDevices: () => useDevices(),
  useUpdateWebhook: () => ({ mutate: vi.fn(), isPending: false }),
}))

const PIXEL = { _id: 'd1', brand: 'Google', model: 'Pixel 8' } as Device
const GALAXY = { _id: 'd2', brand: 'Samsung', model: 'Galaxy S23' } as Device

const webhook = {
  _id: 'w1',
  deliveryUrl: 'https://example.com/hook',
  events: ['MESSAGE_RECEIVED'],
  isActive: true,
  signingSecret: 'a'.repeat(24),
}

// Radix checks pointer-events before dispatching, which jsdom does not compute.
const user = userEvent.setup({ pointerEventsCheck: 0 })

beforeEach(() => {
  vi.clearAllMocks()
  useDevices.mockReturnValue({ data: [PIXEL, GALAXY], isSuccess: true })
})

const renderCard = (deviceIds?: string[]) =>
  renderWithProviders(
    <WebhookCard webhook={{ ...webhook, deviceIds }} onEdit={() => {}} defaultOpen />,
  )

describe('WebhookCard devices', () => {
  it('names the one device the webhook is limited to', () => {
    renderCard(['d1'])
    expect(screen.getByText('Google Pixel 8')).toBeInTheDocument()
  })

  it('counts several devices', () => {
    renderCard(['d1', 'd2'])
    expect(screen.getByText('2 devices')).toBeInTheDocument()
  })

  it('says so when the device no longer exists', () => {
    renderCard(['gone'])
    expect(screen.getByText('Removed device')).toBeInTheDocument()
  })

  it('does not call a device removed while the list is still loading', () => {
    useDevices.mockReturnValue({ data: undefined, isSuccess: false })
    renderCard(['gone'])
    expect(screen.queryByText('Removed device')).not.toBeInTheDocument()
    expect(screen.getByText('1 device')).toBeInTheDocument()
  })

  it('shows all devices when the webhook has no device list', () => {
    renderCard(undefined)
    expect(screen.getByText('All devices')).toBeInTheDocument()
  })

  it('shows all devices for an empty device list', () => {
    renderCard([])
    expect(screen.getByText('All devices')).toBeInTheDocument()
  })
})

describe('WebhookCard added by', () => {
  it('names the app that added the webhook', () => {
    renderWithProviders(
      <WebhookCard
        webhook={{ ...webhook, name: 'Orders', createdBy: { kind: 'app', name: 'Claude' } }}
        onEdit={() => {}}
      />,
    )
    expect(screen.getByText('Orders')).toBeInTheDocument()
    expect(screen.getByText('Added by Claude')).toBeInTheDocument()
  })

  it('shows no label for a webhook without createdBy', () => {
    renderWithProviders(<WebhookCard webhook={webhook} onEdit={() => {}} />)
    expect(screen.queryByText(/Added by/)).not.toBeInTheDocument()
  })
})

describe('WebhookCard Zapier hint', () => {
  const HINT =
    'This webhook has ended. To use the Zap again, turn it on in Zapier, not here. If it is on already, turn it off and on again.'

  it('sends the user to Zapier when a Zapier webhook is off', () => {
    renderWithProviders(
      <WebhookCard webhook={{ ...webhook, isZapier: true, isActive: false }} onEdit={() => {}} />,
    )
    expect(screen.getByText(HINT)).toBeInTheDocument()
  })

  it.each([
    ['a Zapier webhook that is on', { isZapier: true }],
    ['any other webhook that is off', { isActive: false }],
  ])('shows no hint for %s', (_name, fields) => {
    renderWithProviders(<WebhookCard webhook={{ ...webhook, ...fields }} onEdit={() => {}} />)
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })
})

describe('WebhookCard delete dialog', () => {
  const ZAP_TEXT =
    'This also turns off the Zap. To use it again, turn the Zap on in Zapier.'

  // The API leaves isZapier out once someone else changed the address
  it.each([
    ['a Zapier webhook', { isZapier: true }, true],
    ['a Zapier webhook that already ended', { isZapier: true, isActive: false }, false],
    ['any other webhook', {}, false],
  ])('says what happens to the Zap: %s', async (_name, fields, shown) => {
    renderWithProviders(<WebhookCard webhook={{ ...webhook, ...fields }} onEdit={() => {}} />)
    await user.click(screen.getAllByRole('button').at(-1)!)
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete Webhook' })
    expect(dialog).toHaveTextContent('Past delivery history will be preserved.')
    if (shown) expect(dialog).toHaveTextContent(`preserved. ${ZAP_TEXT}`)
    else expect(dialog).not.toHaveTextContent('Zap')
  })
})

describe('deviceSelectionLabel', () => {
  it('reads empty as every device', () => {
    expect(deviceSelectionLabel([], [PIXEL])).toBe('All devices')
  })

  it('names one device and counts more', () => {
    expect(deviceSelectionLabel(['d1'], [PIXEL])).toBe('Google Pixel 8')
    expect(deviceSelectionLabel(['d1', 'd2'], [PIXEL])).toBe('2 devices')
  })
})

function DeviceFieldHarness({ deviceIds }: { deviceIds: string[] }) {
  const form = useForm<{ deviceIds: string[] }>({ defaultValues: { deviceIds } })
  return (
    <Form {...form}>
      <WebhookDeviceField control={form.control} name='deviceIds' />
      <output data-testid='value'>{JSON.stringify(form.watch('deviceIds'))}</output>
    </Form>
  )
}

const formValue = () => JSON.parse(screen.getByTestId('value').textContent ?? '')
const DEFAULT_HINT = 'Pick the devices whose messages this webhook gets, or keep All devices.'
const REMOVED_HINT = 'A selected device was removed. Untick it or pick another device.'

describe('WebhookDeviceField', () => {
  it('starts as all devices with the normal hint', () => {
    renderWithProviders(<DeviceFieldHarness deviceIds={[]} />)
    expect(screen.getByText('All devices')).toBeInTheDocument()
    expect(screen.getByText(DEFAULT_HINT)).toBeInTheDocument()
  })

  it('adds ticked devices and clears them with "All devices"', async () => {
    renderWithProviders(<DeviceFieldHarness deviceIds={[]} />)
    await user.click(screen.getByText('All devices'))

    expect(screen.getByRole('checkbox', { name: 'All devices' })).toBeChecked()
    await user.click(screen.getByRole('checkbox', { name: 'Google Pixel 8' }))
    await user.click(screen.getByRole('checkbox', { name: 'Samsung Galaxy S23' }))

    expect(formValue()).toEqual(['d1', 'd2'])
    expect(screen.getByRole('checkbox', { name: 'All devices' })).not.toBeChecked()
    expect(screen.getByText('2 devices')).toBeInTheDocument()

    await user.click(screen.getByRole('checkbox', { name: 'All devices' }))
    expect(formValue()).toEqual([])
    expect(screen.getByRole('checkbox', { name: 'Google Pixel 8' })).not.toBeChecked()
  })

  it('unticks a device', async () => {
    renderWithProviders(<DeviceFieldHarness deviceIds={['d1', 'd2']} />)
    await user.click(screen.getByText('2 devices'))
    await user.click(screen.getByRole('checkbox', { name: 'Google Pixel 8' }))
    expect(formValue()).toEqual(['d2'])
  })

  it('lists a removed device so it can be unticked', async () => {
    renderWithProviders(<DeviceFieldHarness deviceIds={['gone', 'd1']} />)
    expect(screen.getByText(REMOVED_HINT)).toBeInTheDocument()

    await user.click(screen.getByText('2 devices'))
    const removed = screen.getByRole('checkbox', { name: 'Removed device' })
    expect(removed).toBeChecked()

    await user.click(removed)
    expect(formValue()).toEqual(['d1'])
    expect(screen.getByText(DEFAULT_HINT)).toBeInTheDocument()
  })

  it('does not call a device removed while the list is still loading', () => {
    useDevices.mockReturnValue({ data: undefined, isSuccess: false })
    renderWithProviders(<DeviceFieldHarness deviceIds={['gone']} />)
    expect(screen.queryByText(REMOVED_HINT)).not.toBeInTheDocument()
    expect(screen.getByText('1 device')).toBeInTheDocument()
  })
})
