import { Check, Timer, X } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Device } from '@/lib/api'
import type { SmsMessage } from './types'

// Shared helpers for the message-history screen.

export function formatTimestamp(timestamp: string | null | undefined) {
  if (!timestamp) return 'N/A'
  return new Date(timestamp).toLocaleString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
}

export type StatusBadge = {
  color: string
  icon: ReactNode
  label: string
}

export function getStatusBadge(status: string | undefined): StatusBadge {
  const normalizedStatus = status?.toLowerCase() || 'pending'
  switch (normalizedStatus) {
    case 'pending':
      return {
        color: 'border bg-muted/70 text-warning',
        icon: <Timer className='h-3 w-3' />,
        label: 'Pending',
      }
    case 'sent':
      return {
        color: 'border bg-muted/70 text-foreground',
        icon: <Check className='h-3 w-3' />,
        label: 'Sent',
      }
    case 'delivered':
      return {
        color: 'border bg-muted/70 text-success',
        icon: <Check className='h-3 w-3' />,
        label: 'Delivered',
      }
    case 'failed':
      return {
        color: 'border bg-muted/70 text-destructive',
        icon: <X className='h-3 w-3' />,
        label: 'Failed',
      }
    case 'cancelled':
      return {
        color: 'border bg-muted/70 text-muted-foreground',
        icon: <X className='h-3 w-3' />,
        label: 'Cancelled',
      }
    default:
      return {
        color: 'border bg-muted/70 text-muted-foreground',
        icon: <Timer className='h-3 w-3' />,
        label: normalizedStatus,
      }
  }
}

// Only devices on app version >= 14 report per-message status, and only for
// messages created after the rollout date.
export function reportsStatus(message: SmsMessage, device?: Device): boolean {
  return (
    (device?.appVersionCode ?? 0) >= 14 &&
    new Date(message?.createdAt ?? 0) > new Date('2025-06-05')
  )
}
