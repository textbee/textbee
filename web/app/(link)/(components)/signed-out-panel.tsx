'use client'

import { useEffect, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Routes } from '@/config/routes'
import { takeTypedCode, useIsFramed } from '@/lib/device-link'
import { LinkCard, LinkHead, LinkTopBar, mainButtonClass } from './link-card'

// The signed-out state of a sign-in return page: log in or sign up, then
// come back to returnTo.
export default function SignedOutPanel({
  title,
  returnTo,
  framedText,
  clearTypedCode = false,
  icon,
}: {
  title: string
  returnTo: string
  // Shown in place of the buttons inside another site's frame
  framedText: string
  // The device link page removes a code typed in the dashboard on every load
  clearTypedCode?: boolean
  // Says what the page connects: a phone or an app
  icon: ReactNode
}) {
  const framed = useIsFramed()

  useEffect(() => {
    if (clearTypedCode) takeTypedCode()
  }, [clearTypedCode])

  const back = encodeURIComponent(returnTo)
  if (framed === true) {
    return (
      <LinkCard>
        <p className='pt-2 text-center text-sm'>{framedText}</p>
      </LinkCard>
    )
  }

  return (
    <LinkCard>
      <div className='flex flex-col gap-5'>
        <LinkTopBar />
        <LinkHead icon={icon} title={title} />
        {/* Shown before scripts run too; only a frame hides them */}
        <div className='flex flex-col gap-3'>
          <Button asChild className={mainButtonClass}>
            <a href={`${Routes.login}?redirect=${back}`}>Log in</a>
          </Button>
          <Button asChild variant='outline' className={mainButtonClass}>
            <a href={`${Routes.register}?redirect=${back}`}>Create account</a>
          </Button>
        </div>
      </div>
    </LinkCard>
  )
}
