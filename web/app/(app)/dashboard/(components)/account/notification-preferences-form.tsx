'use client'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Skeleton } from '@/components/ui/skeleton'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import {
  useCurrentUser,
  useUpdateNotificationPreferences,
  type NotificationPreferencesUpdate,
} from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils/errorHandler'

export default function NotificationPreferencesForm() {
  const { toast } = useToast()
  const { data: user, isLoading, isError, refetch } = useCurrentUser()
  const { mutate, isPending } = useUpdateNotificationPreferences()

  if (isLoading) return <Skeleton className='h-10 w-full' />

  if (isError || !user) {
    return (
      <div className='flex items-center justify-between gap-4 text-sm'>
        <p className='text-muted-foreground'>
          Could not load your notification settings.
        </p>
        <Button variant='outline' size='sm' onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }

  // Absent means on
  const deviceOfflineEmail =
    user.notificationPreferences?.deviceOfflineEmail !== false
  const productEmailsOff = user.emailPreferences?.productEmails === false

  const save = (update: NotificationPreferencesUpdate, done: string) =>
    mutate(update, {
      onSuccess: () => toast({ title: done }),
      onError: (err: unknown) => {
        const message = apiErrorMessage(err)
        toast({
          variant: 'destructive',
          title: 'Could not save your setting',
          description:
            typeof message === 'string' && message
              ? message
              : 'Try again in a moment.',
        })
      },
    })

  return (
    <div className='space-y-3'>
      <div className='flex items-start justify-between gap-4'>
        <div className='space-y-1'>
          <Label htmlFor='device-offline-email'>
            Email me when a device goes offline
          </Label>
          <p className='text-sm text-muted-foreground'>
            We send one email when a device stops reporting. To stop alerts for
            one device only, use Offline alerts in its menu on the Devices list.
          </p>
        </div>
        <Switch
          id='device-offline-email'
          checked={deviceOfflineEmail}
          disabled={isPending}
          onCheckedChange={(checked) =>
            save(
              { deviceOfflineEmail: checked },
              checked ? 'Offline emails turned on' : 'Offline emails turned off'
            )
          }
        />
      </div>
      {productEmailsOff && (
        <div className='flex flex-wrap items-center justify-between gap-3 rounded-md border border-warning/30 bg-warning/10 p-3 text-sm'>
          <p className='text-warning'>
            You turned off product emails with the link in an email, so we do
            not send this email.
          </p>
          <Button
            variant='outline'
            size='sm'
            disabled={isPending}
            onClick={() =>
              save({ productEmails: true }, 'Product emails turned on')
            }
          >
            Turn product emails on
          </Button>
        </div>
      )}
    </div>
  )
}
