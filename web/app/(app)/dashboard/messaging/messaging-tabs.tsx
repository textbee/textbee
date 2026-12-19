'use client'

import { usePathname } from 'next/navigation'
import RouteTabs from '@/components/shared/route-tabs'
import { CONVERSATION_REFRESH_MS, useUnreadConversationCount } from '@/lib/api'
import {
  CONVERSATIONS_PATH,
  unreadBadge,
} from '../(components)/conversations/conversation-view'

// Outside Conversations the count only needs to catch up now and then
const BACKGROUND_REFRESH_MS = 60_000

export default function MessagingTabs() {
  const pathname = usePathname()
  const { data } = useUnreadConversationCount(
    pathname === CONVERSATIONS_PATH ? CONVERSATION_REFRESH_MS : BACKGROUND_REFRESH_MS
  )
  const badge = unreadBadge(data?.count)

  return (
    <RouteTabs
      className='mb-6'
      tabs={[
        { href: '/dashboard/messaging', label: 'Send', exact: true },
        { href: '/dashboard/messaging/bulk', label: 'Bulk Send' },
        {
          href: CONVERSATIONS_PATH,
          label: 'Conversations',
          badge,
          badgeLabel: 'unread',
        },
        { href: '/dashboard/messaging/templates', label: 'Templates' },
        { href: '/dashboard/messaging/history', label: 'History' },
        { href: '/dashboard/messaging/api-guide', label: 'API' },
      ]}
    />
  )
}
