'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AlertCircle } from 'lucide-react'
import type { Subscription } from '@/lib/api/types'
import type { RateLimitErrorData } from '@/lib/utils/errorHandler'
import {
  checkoutPath,
  priceTiers,
  promotionInterval,
  promotionLine,
} from '@/lib/plans'
import { useBillingPlans, useSubscription } from '@/lib/api'
import { deriveBillingState, freePromotionEligible } from '@/lib/billing'
import { ExternalLinks } from '@/config/external-links'

function DiscordHelpLine() {
  return (
    <p className="text-xs text-muted-foreground">
      Questions about limits? Ask the{' '}
      <a
        href={ExternalLinks.discord}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium underline underline-offset-2"
      >
        community on Discord
      </a>
      .
    </p>
  )
}

interface RateLimitErrorProps {
  errorData?: RateLimitErrorData
  variant?: 'alert' | 'inline'
  className?: string
}

/**
 * Component for displaying rate limit (429) errors with upgrade option
 */
export function RateLimitError({
  errorData,
  variant = 'alert',
  className,
}: RateLimitErrorProps) {
  const { data: subscription, error: subscriptionError } = useSubscription()
  const { data: plans } = useBillingPlans()
  const message = errorData?.message || 'You have reached your usage limit.'
  const billing = deriveBillingState(subscription)
  const needsPayment = errorData?.paymentHold || billing.hasPaymentIssue
  const pro =
    !needsPayment && freePromotionEligible(subscription)
      ? priceTiers(plans).find((tier) => tier.id === 'pro')
      : undefined
  const promotion = pro?.promotion
  const saleLine = promotion ? promotionLine(promotion, 'Pro') : null
  const interval = subscription?.recurringInterval?.trim().toLowerCase()

  let action: { href: string; label: string } | undefined
  if (!subscription && !subscriptionError) {
    // No button until the plan is known
    action = undefined
  } else if (needsPayment) {
    // An unpaid renewal is fixed by paying, not by a bigger plan.
    action = { href: '/dashboard/account/billing', label: 'Update payment' }
  } else if (promotion && pro) {
    action = {
      href: checkoutPath('pro', promotionInterval(pro), 'app_limit_error'),
      label: `Upgrade for ${promotion.percentOff}% off`,
    }
  } else if (billing.upgradeTier?.id === 'pro') {
    // Also the fallback when the subscription request fails
    action = {
      href: checkoutPath('pro', undefined, 'app_limit_error'),
      label: 'Upgrade Plan',
    }
  } else if (billing.upgradeTier) {
    action = {
      href: checkoutPath(
        billing.upgradeTier.id,
        interval?.startsWith('month')
          ? 'monthly'
          : interval?.startsWith('year')
            ? 'yearly'
            : undefined,
        'app_limit_error'
      ),
      label: `Upgrade to ${billing.upgradeTier.name}`,
    }
  } else {
    action = { href: 'mailto:support@textbee.dev', label: 'Contact support' }
  }
  const waitHint =
    !action || needsPayment ? null : 'or wait for your limit to reset'

  if (variant === 'inline') {
    return (
      <div className={`flex flex-col gap-2 ${className || ''}`}>
        <p className="text-sm text-destructive">{message}</p>
        {saleLine && <p className="text-sm">{saleLine}</p>}
        <div className="flex gap-2 flex-wrap">
          {action && (
            <Button asChild variant="default" size="sm">
              <Link href={action.href}>{action.label}</Link>
            </Button>
          )}
          {waitHint && (
            <p className="text-xs text-muted-foreground flex items-center">
              {waitHint}
            </p>
          )}
        </div>
        <DiscordHelpLine />
      </div>
    )
  }

  return (
    <Alert variant="destructive" className={className}>
      <AlertCircle className="h-4 w-4" />
      <AlertTitle>Limit Reached</AlertTitle>
      <AlertDescription className="flex flex-col gap-3 mt-2">
        <p>{message}</p>
        {saleLine && <p className="text-foreground">{saleLine}</p>}
        <div className="flex gap-2 flex-wrap items-center">
          {action && (
            <Button asChild variant="outline" size="sm">
              <Link href={action.href}>{action.label}</Link>
            </Button>
          )}
          {waitHint && (
            <span className="text-xs text-muted-foreground">{waitHint}</span>
          )}
        </div>
        <DiscordHelpLine />
      </AlertDescription>
    </Alert>
  )
}

/**
 * Formats a rate limit error message for use in toast notifications
 * Since toasts can't contain interactive components, this returns a plain message
 */
export function formatRateLimitMessageForToast(
  errorData?: RateLimitErrorData,
  subscription?: Subscription,
  subscriptionFailed = false
): string {
  const baseMessage = errorData?.message || 'You have reached your usage limit.'
  if (errorData?.paymentHold) return baseMessage
  // No advice until the plan is known
  if (!subscription && !subscriptionFailed) return baseMessage
  const { hasPaymentIssue, upgradeTier } = deriveBillingState(subscription)
  if (hasPaymentIssue) {
    return `${baseMessage} Please update your payment on the billing page.`
  }
  if (!upgradeTier) {
    return `${baseMessage} Please contact support@textbee.dev or wait for your limit to reset.`
  }
  const upgrade =
    upgradeTier.id === 'pro' ? 'upgrade your plan' : `upgrade to ${upgradeTier.name}`
  return `${baseMessage} Please ${upgrade} or wait for your limit to reset.`
}
