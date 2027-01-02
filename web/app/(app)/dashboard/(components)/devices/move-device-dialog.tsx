'use client'

import QRCode from 'react-qr-code'
import { ExternalLink } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { cn, formatDeviceName } from '@/lib/utils'
import type { Device } from '@/lib/api'
import { moveSignInPath, newAppLinks } from './move-app-helpers'

type MoveDeviceDialogProps = {
  device?: Device | null
  /** The old app has no working push, so only the APK, with its always-on service, sends on time. */
  apkOnly: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function MoveDeviceDialog({ device, apkOnly, open, onOpenChange }: MoveDeviceDialogProps) {
  const links = newAppLinks()
  if (!device || !links) return null
  const name = formatDeviceName(device)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90dvh] overflow-y-auto sm:max-w-[460px]'>
        <DialogHeader>
          <DialogTitle>Move to the new app</DialogTitle>
          <DialogDescription>
            The device ID, message history, webhooks and API keys stay the same.
          </DialogDescription>
        </DialogHeader>
        <ol className='space-y-4 text-sm'>
          <li>
            <p className='font-medium'>1. Install the new textbee app</p>
            <p className='mt-1 text-muted-foreground'>
              Scan the code with the phone, or open the link on it.
            </p>
            <div className='mt-2 flex items-center gap-4'>
              <div className='rounded-md border bg-white p-2'>
                <QRCode
                  value={apkOnly ? links.apkUrl : links.listingUrl}
                  size={104}
                  aria-label='QR code of the app link'
                />
              </div>
              <div className='flex flex-col gap-1.5 text-xs'>
                {!apkOnly && (
                  <a
                    href={links.listingUrl}
                    target='_blank'
                    rel='noreferrer'
                    className='inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline'
                  >
                    Open the app link
                    <ExternalLink aria-hidden className='h-3 w-3' />
                  </a>
                )}
                <a
                  href={links.apkUrl}
                  target='_blank'
                  rel='noreferrer'
                  className={cn(
                    'inline-flex items-center gap-1 underline-offset-2 hover:underline',
                    apkOnly ? 'font-medium text-primary' : 'text-muted-foreground'
                  )}
                >
                  {apkOnly ? 'Download the APK' : 'Or download the APK'}
                  <ExternalLink aria-hidden className='h-3 w-3' />
                </a>
              </div>
            </div>
          </li>
          <li>
            <p className='font-medium'>2. Open it and sign in</p>
            <p className='mt-1 text-muted-foreground'>
              The new app is named textbee. Tap Get Started, then Sign in with textbee. The app
              shows a code.
            </p>
          </li>
          <li>
            <p className='font-medium'>3. Pick &ldquo;{name}&rdquo;</p>
            <p className='mt-1 text-muted-foreground'>
              On the sign-in page, enter the code and choose this device, not a new one.{' '}
              <a
                href={moveSignInPath(device._id)}
                className='font-medium text-primary underline-offset-2 hover:underline'
              >
                Open the sign-in page
              </a>
            </p>
          </li>
          <li>
            <p className='font-medium'>4. Set up the new app</p>
            <p className='mt-1 text-muted-foreground'>
              Allow SMS when the app asks. Settings from the old app do not move, so set
              them again. Turn on Receive SMS if you use it.
              {apkOnly && ' Keep the textbee notification on, so messages leave faster.'}
            </p>
          </li>
          <li>
            <p className='font-medium'>5. Remove the old app</p>
            <p className='mt-1 text-muted-foreground'>
              If you receive SMS, first turn off Receive SMS in the old app. Then send an SMS
              to the phone and check that it shows in the dashboard. Wait until the old app has
              sent its last messages. After that, go to
              Settings &gt; Apps on the phone and remove the old app. It is the one named
              textbee.dev. Keep the new one, named textbee.
            </p>
          </li>
        </ol>
        <DialogFooter>
          <Button variant='outline' onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
