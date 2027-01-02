'use client'

import { useId } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { useDevices, type Device } from '@/lib/api'
import { formatDeviceName } from '@/lib/utils'

const deviceName = (device: Device) =>
  formatDeviceName(device) || 'Unnamed device'

// Card and trigger text for a device selection. Empty means every device.
// `devices` is undefined until the list has loaded, so an unknown id is only
// called removed once it is known to be missing.
export function deviceSelectionLabel(ids: string[], devices?: Device[]) {
  if (ids.length === 0) return 'All devices'
  if (ids.length > 1) return `${ids.length} devices`
  if (!devices) return '1 device'
  const device = devices.find((d) => d._id === ids[0])
  return device ? deviceName(device) : 'Removed device'
}

interface WebhookDeviceFieldProps<T extends FieldValues> {
  control: Control<T>
  name: Path<T>
}

// Lets a webhook be limited to the messages some devices handle.
export function WebhookDeviceField<T extends FieldValues>({
  control,
  name,
}: WebhookDeviceFieldProps<T>) {
  const { data: devices = [], isSuccess } = useDevices()
  const idPrefix = useId()

  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => {
        const value: string[] = Array.isArray(field.value) ? field.value : []
        const toggle = (id: string, checked: boolean) =>
          field.onChange(
            checked ? [...value, id] : value.filter((v) => v !== id)
          )

        // A webhook can list a device that was removed since. Keep it visible
        // so the user can untick it.
        const removedIds = isSuccess
          ? value.filter((id) => !devices.some((d) => d._id === id))
          : []

        const rows = [
          ...removedIds.map((id) => ({ id, label: 'Removed device' })),
          ...devices.map((d) => ({ id: d._id, label: deviceName(d) })),
        ]

        return (
          <FormItem>
            <FormLabel>Devices</FormLabel>
            <Popover>
              <PopoverTrigger asChild>
                <FormControl>
                  <Button
                    type='button'
                    variant='outline'
                    className='w-full justify-between font-normal'
                  >
                    <span className='truncate'>
                      {deviceSelectionLabel(
                        value,
                        isSuccess ? devices : undefined
                      )}
                    </span>
                    <ChevronDown className='h-4 w-4 shrink-0 text-muted-foreground' />
                  </Button>
                </FormControl>
              </PopoverTrigger>
              <PopoverContent
                align='start'
                className='max-h-72 w-[min(20rem,calc(100vw-2rem))] overflow-y-auto p-2'
              >
                <div className='flex items-center gap-2 rounded-md px-2 py-1.5'>
                  <Checkbox
                    id={`${idPrefix}-all`}
                    checked={value.length === 0}
                    onCheckedChange={() => field.onChange([])}
                  />
                  <label
                    htmlFor={`${idPrefix}-all`}
                    className='flex-1 cursor-pointer text-sm'
                  >
                    All devices
                  </label>
                </div>
                {rows.map((row) => {
                  const checkboxId = `${idPrefix}-${row.id}`
                  return (
                    <div
                      key={row.id}
                      className='flex items-center gap-2 rounded-md px-2 py-1.5'
                    >
                      <Checkbox
                        id={checkboxId}
                        checked={value.includes(row.id)}
                        onCheckedChange={(checked) =>
                          toggle(row.id, checked === true)
                        }
                      />
                      <label
                        htmlFor={checkboxId}
                        className='flex-1 cursor-pointer truncate text-sm'
                      >
                        {row.label}
                      </label>
                    </div>
                  )
                })}
              </PopoverContent>
            </Popover>
            <FormDescription>
              {removedIds.length > 0
                ? 'A selected device was removed. Untick it or pick another device.'
                : 'Pick the devices whose messages this webhook gets, or keep All devices.'}
            </FormDescription>
            <FormMessage />
          </FormItem>
        )
      }}
    />
  )
}
