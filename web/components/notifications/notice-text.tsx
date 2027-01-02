'use client'

import Link from 'next/link'
import { Fragment, type ReactNode } from 'react'
import { withNoticeSource } from '@/lib/analytics/checkout-source'
import { parseNoticeText, type InlineNode } from '@/lib/notices/text'

const LINK_CLASS = 'font-medium underline underline-offset-2'

function Inline({
  nodes,
  noticeId,
  onLink,
}: {
  nodes: InlineNode[]
  noticeId: string
  onLink: () => void
}): ReactNode {
  return nodes.map((node, index) => {
    if (node.type === 'text') return <Fragment key={index}>{node.text}</Fragment>
    const children = (
      <Inline nodes={node.children} noticeId={noticeId} onLink={onLink} />
    )
    if (node.type === 'bold') {
      return (
        <span key={index} className='font-medium text-foreground'>
          {children}
        </span>
      )
    }
    return node.link.external ? (
      <a
        key={index}
        href={node.link.href}
        target='_blank'
        rel='noopener noreferrer'
        className={LINK_CLASS}
        onClick={onLink}
      >
        {children}
      </a>
    ) : (
      <Link
        key={index}
        href={withNoticeSource(node.link.href, noticeId)}
        className={LINK_CLASS}
        onClick={onLink}
      >
        {children}
      </Link>
    )
  })
}

/**
 * The body of a notice. The first line is inline, so it can follow the title in
 * the same paragraph.
 */
export function NoticeText({
  text,
  ...rest
}: {
  text: string
  noticeId: string
  onLink: () => void
}) {
  return parseNoticeText(text).map((block, index) => {
    if (block.type === 'list') {
      return (
        <ul key={index} className='mt-1 list-disc pl-5 text-left'>
          {block.items.map((nodes, item) => (
            <li key={item}>
              <Inline nodes={nodes} {...rest} />
            </li>
          ))}
        </ul>
      )
    }
    const line = <Inline nodes={block.nodes} {...rest} />
    if (index === 0) return <Fragment key={index}>{line}</Fragment>
    return (
      <span key={index} className={block.nodes.length ? 'mt-1 block' : 'block h-2'}>
        {line}
      </span>
    )
  })
}
