import type { NotificationAction, ServedNotification } from '@/lib/api/types'
import { withNoticeSource } from '@/lib/analytics/checkout-source'
import { polarCustomerPortalRequestUrl } from '@/config/external-links'
import { Routes } from '@/config/routes'
import { checkoutPath, type BillingInterval } from '@/lib/plans'
import { noticeLink } from './links'

/** One button of a notice, ready to show. */
export interface NoticeAction {
  /** Its position in the feed. The server reads the action by it. */
  index: number
  type: string
  label: string
  icon?: string
  secondary: boolean
  /** Absent for a button that only closes the notice. */
  href?: string
  external: boolean
  newTab: boolean
  closes: boolean
}

type Target = Pick<NoticeAction, 'href' | 'external' | 'newTab'>

const CHECKOUT_PLANS = ['pro', 'scale']

const intervalOf = (value: unknown): BillingInterval | undefined =>
  value === 'monthly' || value === 'yearly' ? value : undefined

/** Null for a type or a link this dashboard does not know. */
function targetOf(
  action: NotificationAction,
  notice: ServedNotification,
  email: string | null | undefined,
): Target | null {
  const inside = (href: string, newTab = false): Target => ({
    href: withNoticeSource(href, notice.id),
    external: false,
    newTab,
  })
  switch (action.type ?? 'link') {
    case 'link': {
      const link = noticeLink(action.href)
      if (!link) return null
      if (!link.external) return inside(link.href, action.target === 'blank')
      return { ...link, newTab: action.target !== 'self' }
    }
    case 'checkout':
      return action.plan && CHECKOUT_PLANS.includes(action.plan)
        ? inside(checkoutPath(action.plan, intervalOf(action.interval), 'notice'))
        : null
    case 'payment_portal':
      return {
        href: polarCustomerPortalRequestUrl(email),
        external: true,
        newTab: true,
      }
    case 'verify_email':
      return inside(Routes.verifyEmail)
    case 'snooze':
    case 'done':
      // The server refuses to close a notice that cannot be closed.
      return notice.dismissible ? { external: false, newTab: false } : null
    default:
      return null
  }
}

/** The buttons to show. An action that is not complete is left out. */
export function noticeActions(
  notice: ServedNotification,
  email?: string | null,
): NoticeAction[] {
  const actions: NoticeAction[] = []
  const all = Array.isArray(notice.actions) ? notice.actions : []
  all.forEach((action, index) => {
    if (!action || typeof action.label !== 'string' || !action.label) return
    const target = targetOf(action, notice, email)
    if (!target) return
    actions.push({
      ...target,
      index,
      type: action.type ?? 'link',
      label: action.label,
      icon: action.icon,
      secondary: action.style === 'secondary' || actions.length > 0,
      closes:
        !target.href || (action.closeOnClick ?? notice.placement === 'modal'),
    })
  })
  return actions
}
