'use client'

import Link from 'next/link'
import { Button, type ButtonProps } from '@/components/ui/button'
import type { NoticeAction } from '@/lib/notices/actions'
import { noticeIcon } from './icons'

/** One button of a notice: a link, or a button that only closes the notice. */
export function NoticeButton({
  action,
  onPress,
  ...props
}: {
  action: NoticeAction
  onPress: (action: NoticeAction) => void
} & Pick<ButtonProps, 'variant' | 'size' | 'className'>) {
  const Icon = noticeIcon(action.icon)
  const atEnd = action.icon === 'arrow-up-right'
  const content = (
    <>
      {Icon && !atEnd ? <Icon className='mr-2 h-4 w-4' /> : null}
      {action.label}
      {Icon && atEnd ? <Icon className='ml-1 h-4 w-4' /> : null}
    </>
  )
  const onClick = () => onPress(action)

  if (!action.href) {
    return (
      <Button type='button' onClick={onClick} {...props}>
        {content}
      </Button>
    )
  }
  const tab = action.newTab
    ? { target: '_blank', rel: 'noopener noreferrer' }
    : undefined
  return (
    <Button asChild onClick={onClick} {...props}>
      {action.external ? (
        <a href={action.href} {...tab}>
          {content}
        </a>
      ) : (
        <Link href={action.href} {...tab}>
          {content}
        </Link>
      )}
    </Button>
  )
}
