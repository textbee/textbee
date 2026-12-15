'use client'

import { useState } from 'react'
import { BookmarkPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import TemplateFormDialog from './template-form-dialog'

type SaveAsTemplateButtonProps = {
  // The text of the message box
  text: string
  className?: string
}

// "Save as template" next to a message box. Off while the box is empty.
export default function SaveAsTemplateButton({ text, className }: SaveAsTemplateButtonProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type='button'
        variant='ghost'
        size='sm'
        className={className ?? 'h-7 gap-1.5 px-2 text-xs text-muted-foreground'}
        disabled={!text.trim()}
        onClick={() => setOpen(true)}
      >
        <BookmarkPlus className='h-3.5 w-3.5' aria-hidden />
        Save as template
      </Button>
      <TemplateFormDialog open={open} onOpenChange={setOpen} initialBody={text} />
    </>
  )
}
