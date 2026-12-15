'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ChevronDown, FileText, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { useMessageTemplates, type MessageTemplate } from '@/lib/api'
import { EMPTY_TEMPLATES_TEXT, TEMPLATES_PATH } from './template-limits'

type TemplatePickerProps = {
  // Copies the template into the message box
  onPick: (template: MessageTemplate) => void
  className?: string
}

// "Templates" button next to a message box. Every state has a next step:
// loading, error with retry, empty with a link, and the list.
export default function TemplatePicker({ onPick, className }: TemplatePickerProps) {
  const [open, setOpen] = useState(false)
  // Loads on first open, so a message box costs no request
  const { data: templates, isPending, isError, refetch, isFetching } =
    useMessageTemplates({ enabled: open })

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          className={className ?? 'h-7 gap-1.5 px-2 text-xs text-muted-foreground'}
        >
          <FileText className='h-3.5 w-3.5' aria-hidden />
          Templates
          <ChevronDown className='h-3.5 w-3.5' aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-80 p-0'>
        <div className='max-h-72 overflow-y-auto p-1'>
          {isPending ? (
            <p className='flex items-center gap-2 px-3 py-4 text-sm text-muted-foreground'>
              <Spinner size='sm' />
              Loading templates...
            </p>
          ) : isError ? (
            <div role='alert' className='space-y-2 px-3 py-4'>
              <p className='text-sm text-destructive'>Could not load templates.</p>
              <Button
                type='button'
                variant='outline'
                size='sm'
                disabled={isFetching}
                onClick={() => void refetch()}
              >
                <RefreshCw className='mr-1.5 h-3.5 w-3.5' />
                Try again
              </Button>
            </div>
          ) : templates.length === 0 ? (
            <p className='px-3 py-4 text-sm text-muted-foreground'>
              {EMPTY_TEMPLATES_TEXT}
            </p>
          ) : (
            <ul aria-label='Templates'>
              {templates.map((template) => (
                <li key={template.id}>
                  <button
                    type='button'
                    className='w-full rounded-md px-3 py-2 text-left hover:bg-muted focus-visible:bg-muted focus-visible:outline-none'
                    onClick={() => {
                      onPick(template)
                      setOpen(false)
                    }}
                  >
                    <span className='block truncate text-sm font-medium'>
                      {template.name}
                    </span>
                    <span className='block truncate text-xs text-muted-foreground'>
                      {template.body}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className='border-t border-border px-3 py-2'>
          <Link
            href={TEMPLATES_PATH}
            className='text-xs font-medium text-primary underline-offset-2 hover:underline'
          >
            Manage templates
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  )
}
