'use client'

import { useEffect, useId, useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { useSetOfflineAlerts, type Device } from '@/lib/api'
import { formatDeviceName } from '@/lib/utils'
import { apiErrorText } from '@/lib/utils/errorHandler'
import {
  SHORT_ALERT_MINUTES,
  alertMinutes,
  alertTimeLabel,
  alertTimeOptions,
} from './alert-time'

const KEEP_ONLINE_GUIDE =
  'https://textbee.dev/docs/troubleshooting/keep-the-phone-online#settings-for-each-phone-maker'

type AlertTimeDialogProps = {
  device?: Device | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function AlertTimeDialog({ device, open, onOpenChange }: AlertTimeDialogProps) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open && Boolean(device)}
      // Stays open during a save, so a failed one shows its error
      onOpenChange={(next) => !saving && onOpenChange(next)}
    >
      <DialogContent className='sm:max-w-[420px]'>
        <DialogHeader>
          <DialogTitle>Offline alert time</DialogTitle>
          <DialogDescription>
            {device && formatDeviceName(device)}
          </DialogDescription>
        </DialogHeader>
        {/* Mounts on open, so the field starts from the saved time */}
        {device && (
          <AlertTimeForm
            key={device._id}
            device={device}
            onSaving={setSaving}
            onDone={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

// A short time needs an app that Android does not put to sleep
function KeepAwakeNote({ device }: { device: Device }) {
  const unrestricted = device.powerInfo?.isIgnoringBatteryOptimizations === true
  return (
    <p className='text-xs leading-5 text-muted-foreground'>
      {unrestricted ? (
        <>
          Battery usage is Unrestricted on this device, which helps to prevent
          false alerts. Some phone brands need one more setting.
        </>
      ) : (
        <>
          To prevent false alerts, stop Android from putting the app to sleep. In
          the textbee app, open Settings &gt; Device health and set battery usage
          to <span className='font-medium text-foreground'>Unrestricted</span>.
        </>
      )}{' '}
      <a
        href={KEEP_ONLINE_GUIDE}
        target='_blank'
        rel='noreferrer'
        className='font-medium text-primary underline-offset-2 hover:underline'
      >
        Steps for your phone
      </a>
    </p>
  )
}

function AlertTimeForm({
  device,
  onSaving,
  onDone,
}: {
  device: Device
  onSaving: (saving: boolean) => void
  onDone: () => void
}) {
  const fieldId = useId()
  const { toast } = useToast()
  const [stored] = useState(device.offlineAlertAfterMinutes ?? null)
  const [minutes, setMinutes] = useState(() => alertMinutes(device))
  const { mutate, isPending, error } = useSetOfflineAlerts()

  // onSettled does not run when the device goes away during a save
  useEffect(() => () => onSaving(false), [onSaving])

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    // The dialog is portalled, but React still bubbles submit to a parent form
    e.stopPropagation()
    if (isPending || minutes === null) return
    // The default is stored as no time, so the device follows it
    const afterMinutes =
      minutes === device.offlineAlertDefaultMinutes ? null : minutes
    if (afterMinutes === stored) return onDone()
    onSaving(true)
    mutate(
      {
        id: device._id,
        afterMinutes,
      },
      {
        onSuccess: () => {
          toast({
            title: 'Offline alert time saved',
            description: `This device now uses ${alertTimeLabel(minutes)}.`,
          })
          onDone()
        },
        onSettled: () => onSaving(false),
      }
    )
  }

  return (
    <form onSubmit={save} className='space-y-4'>
      <div className='space-y-1.5'>
        <Label htmlFor={fieldId}>Alert me when it is silent for</Label>
        <Select
          value={String(minutes)}
          onValueChange={(value) => setMinutes(Number(value))}
          disabled={isPending}
        >
          <SelectTrigger id={fieldId} className='max-md:h-11'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {alertTimeOptions(device).map((option) => (
              <SelectItem
                key={option.minutes}
                value={String(option.minutes)}
                className='max-md:py-2.5'
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {/* Always there, so a screen reader reads the note when it appears */}
        <div role='status'>
          {minutes !== null && minutes < SHORT_ALERT_MINUTES && (
            <KeepAwakeNote device={device} />
          )}
        </div>
      </div>

      {error && (
        <p role='alert' className='text-sm text-destructive'>
          {apiErrorText(error, 'The time was not saved. Try again.')}
        </p>
      )}

      <DialogFooter className='gap-2 sm:gap-0'>
        <Button type='button' variant='outline' onClick={onDone} disabled={isPending}>
          Cancel
        </Button>
        <Button type='submit' disabled={isPending}>
          {isPending && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
          Save
        </Button>
      </DialogFooter>
    </form>
  )
}
