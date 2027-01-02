import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Device } from '@/lib/api'
import { alertMinutes, alertTimeLabel, alertTimeOptions } from './alert-time'
import { AlertTimeDialog } from './alert-time-dialog'

const { mutate, state } = vi.hoisted(() => ({
  mutate: vi.fn(),
  state: { error: null as unknown },
}))
vi.mock('@/lib/api', () => ({
  useSetOfflineAlerts: () => ({ mutate, isPending: false, error: state.error }),
}))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }))

const device = (over: Partial<Device> = {}) =>
  ({
    _id: 'device_1',
    brand: 'Google',
    model: 'Pixel 8',
    offlineAlertDefaultMinutes: 720,
    ...over,
  }) as Device

describe('alert time', () => {
  it('names a time in hours, or in minutes when it is not whole hours', () => {
    expect([60, 90, 720, 2880].map(alertTimeLabel)).toEqual([
      '1 hour',
      '90 minutes',
      '12 hours',
      '48 hours',
    ])
  })

  it('is the time of the device, else the default', () => {
    expect(alertMinutes(device())).toBe(720)
    expect(alertMinutes(device({ offlineAlertAfterMinutes: 60 }))).toBe(60)
  })

  it('is not there with alerts off, or from an older API', () => {
    expect(alertMinutes(device({ offlineAlertsEnabled: false }))).toBeNull()
    expect(
      alertMinutes(device({ offlineAlertDefaultMinutes: undefined }))
    ).toBeNull()
  })

  it('lists a default and an own time that are not among the choices', () => {
    const options = alertTimeOptions(
      device({ offlineAlertDefaultMinutes: 30, offlineAlertAfterMinutes: 90 })
    )
    expect(options.map((o) => o.label)).toEqual([
      '30 minutes (default)',
      '1 hour',
      '90 minutes',
      '2 hours',
      '6 hours',
      '12 hours',
      '24 hours',
      '48 hours',
    ])
  })
})

describe('AlertTimeDialog', () => {
  afterEach(() => {
    mutate.mockReset()
    state.error = null
  })

  const open = (d: Device, onOpenChange = vi.fn()) => {
    render(<AlertTimeDialog device={d} open onOpenChange={onOpenChange} />)
    return onOpenChange
  }
  const pick = async (label: string) => {
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    await userEvent.click(await screen.findByRole('option', { name: label }))
  }
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save' }))

  it('saves a shorter time and says how to keep the app awake', async () => {
    open(device())
    expect(screen.getByRole('combobox')).toHaveTextContent('12 hours (default)')
    expect(screen.queryByText(/prevent false alerts/)).not.toBeInTheDocument()

    await pick('1 hour')
    expect(screen.getByText(/To prevent false alerts/)).toBeInTheDocument()
    save()

    expect(mutate).toHaveBeenCalledWith(
      { id: 'device_1', afterMinutes: 60 },
      expect.anything()
    )
  })

  it('does not ask for a battery setting that is already right', () => {
    open(
      device({
        offlineAlertAfterMinutes: 60,
        powerInfo: { isIgnoringBatteryOptimizations: true },
      })
    )

    expect(screen.queryByText(/To prevent false alerts/)).not.toBeInTheDocument()
    expect(
      screen.getByText(/Battery usage is Unrestricted on this device/)
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Steps for your phone' })
    ).toHaveAttribute('href', expect.stringContaining('keep-the-phone-online'))
  })

  it('goes back to the default as no time', async () => {
    open(device({ offlineAlertAfterMinutes: 60 }))
    await pick('12 hours (default)')
    save()

    expect(mutate).toHaveBeenCalledWith(
      { id: 'device_1', afterMinutes: null },
      expect.anything()
    )
  })

  it('clears an own time that equals the default', () => {
    open(device({ offlineAlertAfterMinutes: 720 }))
    save()

    expect(mutate).toHaveBeenCalledWith(
      { id: 'device_1', afterMinutes: null },
      expect.anything()
    )
  })

  it('cannot be closed while a save runs', async () => {
    const onOpenChange = open(device())
    await pick('1 hour')
    save()

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onOpenChange).not.toHaveBeenCalled()

    act(() => mutate.mock.calls[0][1].onSettled())
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('can be closed again when the device goes away during a save', async () => {
    const onOpenChange = vi.fn()
    const dialog = (d: Device | null) => (
      <AlertTimeDialog device={d} open onOpenChange={onOpenChange} />
    )
    const { rerender } = render(dialog(device()))
    await pick('1 hour')
    save()
    rerender(dialog(null))
    rerender(dialog(device({ _id: 'device_2' })))

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes without a request when nothing changed', () => {
    const onOpenChange = open(device())
    save()

    expect(mutate).not.toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('stays open with the error of a failed save', () => {
    state.error = { response: { status: 404, data: { error: 'Device not found' } } }
    const onOpenChange = open(device())

    expect(screen.getByRole('alert')).toHaveTextContent('Device not found')
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
