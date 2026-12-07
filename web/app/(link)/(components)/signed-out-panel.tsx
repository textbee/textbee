'use client'

import { useEffect } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Routes } from '@/config/routes'
import { takeTypedCode, useIsFramed } from '@/lib/device-link'

// The signed-out state of a sign-in return page: log in or sign up, then
// come back to returnTo.
export default function SignedOutPanel({
  title,
  returnTo,
  framedText,
  clearTypedCode = false,
}: {
  title: string
  returnTo: string
  // Shown in place of the buttons inside another site's frame
  framedText: string
  // The device link page removes a code typed in the dashboard on every load
  clearTypedCode?: boolean
}) {
  const framed = useIsFramed()

  useEffect(() => {
    if (clearTypedCode) takeTypedCode()
  }, [clearTypedCode])

  const back = encodeURIComponent(returnTo)
  if (framed === true) {
    return (
      <Card className='w-full max-w-[560px] rounded-2xl'>
        <CardContent className='px-5 py-6 sm:px-7 sm:py-8'>
          <p className='text-sm'>{framedText}</p>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card className='w-full max-w-[560px] rounded-2xl'>
      <CardContent className='flex flex-col gap-5 px-5 py-6 sm:px-7 sm:py-8'>
        <h1 className='text-xl font-semibold leading-7 tracking-tight'>{title}</h1>
        {/* Shown before scripts run too; only a frame hides them */}
        <div className='flex flex-col gap-2 sm:flex-row'>
          <Button asChild className='sm:flex-1'>
            <a href={`${Routes.login}?redirect=${back}`}>Log in</a>
          </Button>
          <Button asChild variant='outline' className='sm:flex-1'>
            <a href={`${Routes.register}?redirect=${back}`}>Create account</a>
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
