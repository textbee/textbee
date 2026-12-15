'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ChevronDown, FileText, RefreshCw, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Spinner } from '@/components/ui/spinner'
import { useMessageTemplatePages, type MessageTemplate } from '@/lib/api'
import {
  EMPTY_TEMPLATES_TEXT,
  MAX_TEMPLATE_NAME,
  PICKER_PAGE_SIZE,
  TEMPLATES_PATH,
} from './template-limits'

const SEARCH_DEBOUNCE_MS = 300

type TemplatePickerProps = {
  // Copies the template into the message box
  onPick: (template: MessageTemplate) => void
  className?: string
}

// "Templates" button next to a message box. Every state has a next step:
// loading, error with retry, empty with a link, no match with a clear
// button, and the list with Load more.
export default function TemplatePicker({ onPick, className }: TemplatePickerProps) {
  const [open, setOpen] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput])

  // Loads on first open, so a message box costs no request
  const {
    data,
    isPending,
    isError,
    refetch,
    isFetching,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useMessageTemplatePages({ search, limit: PICKER_PAGE_SIZE }, { enabled: open })
  const templates = data?.pages.flatMap((page) => page.data) ?? []

  const clearSearch = () => {
    setSearchInput('')
    setSearch('')
  }

  // Every close, by dismissal or by a pick, starts the next open unfiltered
  const changeOpen = (next: boolean) => {
    setOpen(next)
    if (!next) clearSearch()
  }

  return (
    <Popover
      open={open}
      onOpenChange={changeOpen}
    >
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
        <div className='relative border-b border-border p-2'>
          <Search
            className='pointer-events-none absolute left-4 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground'
            aria-hidden
          />
          <Input
            value={searchInput}
            maxLength={MAX_TEMPLATE_NAME}
            placeholder='Search templates'
            aria-label='Search templates'
            className='h-8 pl-7 text-sm'
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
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
          ) : templates.length === 0 && search ? (
            <div className='space-y-2 px-3 py-4'>
              <p className='text-sm text-muted-foreground'>
                No templates match &quot;{search}&quot;.
              </p>
              <Button type='button' variant='outline' size='sm' onClick={clearSearch}>
                Clear search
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
                      changeOpen(false)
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
              {hasNextPage && (
                <li className='px-2 py-1'>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='w-full'
                    disabled={isFetchingNextPage}
                    onClick={() => void fetchNextPage()}
                  >
                    {isFetchingNextPage && <Spinner size='sm' className='mr-2' />}
                    {isFetchingNextPage ? 'Loading...' : 'Load more'}
                  </Button>
                </li>
              )}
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
