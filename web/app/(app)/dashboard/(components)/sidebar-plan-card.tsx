'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { isNewAccountQuiet } from '@/components/notifications/new-account-quiet'
import {
  useBillingPlans,
  useCurrentUser,
  useDevices,
  useSubscription,
} from '@/lib/api'
import { deriveBillingState } from '@/lib/billing'
import { cn } from '@/lib/utils'
import { pickPlanFact, type PlanFact, type PlanFactTone } from './sidebar-plan-fact'

export const PLAN_FACT_ROTATION_KEY = 'tb_sidebar_plan_fact'

function readRotation(): number {
  try {
    const value = Number(window.localStorage.getItem(PLAN_FACT_ROTATION_KEY))
    return Number.isFinite(value) && value >= 0 ? value : 0
  } catch {
    return 0
  }
}

function writeRotation(value: number) {
  try {
    window.localStorage.setItem(PLAN_FACT_ROTATION_KEY, String(value))
  } catch {
    // Storage blocked: the card stays on devices
  }
}

const FILL: Record<PlanFactTone, string> = {
  normal: 'bg-foreground',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
}

const LINE: Record<PlanFactTone, string> = {
  normal: 'text-muted-foreground',
  warning: 'text-warning',
  destructive: 'text-destructive',
}

// Plan status above the sidebar footer: one usage fact and the next plan
export default function SidebarPlanCard() {
  const subscription = useSubscription()
  const devices = useDevices()
  const user = useCurrentUser()
  const { data: plans } = useBillingPlans()
  // Safe to read in render: the card shows nothing until the client query has data
  const [rotation] = useState(readRotation)

  useEffect(() => {
    writeRotation(rotation + 1)
  }, [rotation])

  const usage = subscription.data?.usage
  // A failed refetch keeps the last data, so only missing usage hides the card
  if (!usage) return null
  if (devices.isLoading || user.isLoading) return null

  const fact = pickPlanFact({
    planName: subscription.data?.plan?.name,
    usage,
    activeDevices: devices.data
      ? devices.data.filter((device) => device.enabled).length
      : undefined,
    plans,
    rotation,
    quiet: isNewAccountQuiet(user.data),
    paymentIssue: deriveBillingState(subscription.data).hasPaymentIssue,
  })
  if (!fact) return null

  return (
    <div className='space-y-2 border-t border-border px-4 py-3 text-xs'>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='text-muted-foreground'>{fact.label}</span>
        <span className='font-medium tabular-nums text-foreground'>{fact.value}</span>
      </div>
      <PlanFactMeter fact={fact} />
      {fact.line && <p className={LINE[fact.tone]}>{fact.line}</p>}
      {fact.link && (
        <Link href={fact.link.href} className='inline-block font-medium text-primary hover:underline'>
          {fact.link.label}
        </Link>
      )}
    </div>
  )
}

function PlanFactMeter({ fact }: { fact: PlanFact }) {
  if (fact.slots) {
    // The value above carries the meaning; slots only show it
    return (
      <div className='flex gap-1' aria-hidden='true' data-testid='plan-slots'>
        {Array.from({ length: fact.slots.total }, (_, i) => (
          <span
            key={i}
            data-slot={i < fact.slots!.filled ? 'used' : i < fact.slots!.included ? 'free' : 'next'}
            className={cn(
              'h-1 flex-1 rounded-full',
              i < fact.slots!.filled
                ? FILL[fact.tone]
                : i < fact.slots!.included
                  ? 'bg-foreground/10'
                  : 'border border-dashed border-foreground/30'
            )}
          />
        ))}
      </div>
    )
  }
  if (fact.limit === undefined) return null
  const percent = fact.limit === 0 ? 100 : Math.min(100, (fact.used / fact.limit) * 100)
  return (
    <div
      role='progressbar'
      aria-label={fact.label}
      aria-valuemin={0}
      aria-valuemax={fact.limit}
      aria-valuenow={Math.min(fact.used, fact.limit)}
      aria-valuetext={fact.value}
      className='h-1 overflow-hidden rounded-full bg-foreground/10'
    >
      <div className={cn('h-full rounded-full', FILL[fact.tone])} style={{ width: `${percent}%` }} />
    </div>
  )
}
