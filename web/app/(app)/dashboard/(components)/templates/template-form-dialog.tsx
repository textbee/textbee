'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import {
  useCreateMessageTemplate,
  useBillingPlans,
  useMessageTemplateCount,
  useSubscription,
  useUpdateMessageTemplate,
  type MessageTemplate,
} from '@/lib/api'
import { formatError } from '@/lib/utils/errorHandler'
import { cn } from '@/lib/utils'
import {
  BILLING_PATH,
  countLabel,
  limitReachedText,
  MAX_TEMPLATE_BODY,
  MAX_TEMPLATE_NAME,
  TEMPLATES_PATH,
  templateCap,
  templateUpgradeAvailable,
} from './template-limits'

type TemplateFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Set to edit a template, unset to create one
  template?: MessageTemplate
  // Text a new template starts with, from a message box
  initialBody?: string
  // False on the Templates page itself, so it links nowhere
  showManageLink?: boolean
}

// Create or edit one template: name and text, both limited as typed
export default function TemplateFormDialog({
  open,
  onOpenChange,
  ...props
}: TemplateFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className='sm:max-w-[520px]'>
        {/* Mounts on each open, so every open starts from the given text */}
        <TemplateForm {...props} close={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function TemplateForm({
  template,
  initialBody = '',
  showManageLink = true,
  close,
}: Omit<TemplateFormDialogProps, 'open' | 'onOpenChange'> & { close: () => void }) {
  const { toast } = useToast()
  const [name, setName] = useState(template?.name ?? '')
  const [body, setBody] = useState(template?.body ?? initialBody)
  const create = useCreateMessageTemplate()
  const update = useUpdateMessageTemplate()
  const { data: count = 0 } = useMessageTemplateCount({ enabled: !template })
  const { data: subscription } = useSubscription({ enabled: !template })
  const { data: plans } = useBillingPlans({ enabled: !template })
  const mutation = template ? update : create

  const limit = subscription?.usage?.templateLimit
  const { cap, planLimit } = templateCap(limit)
  // Upgrade only when a bigger plan allows more templates; else support text
  const canUpgrade = templateUpgradeAvailable(subscription, plans, limit)
  const atLimit = !template && count >= cap
  const nameTooLong = name.trim().length > MAX_TEMPLATE_NAME
  // A message box can hold more than a template: say so, never cut it
  const bodyTooLong = body.length > MAX_TEMPLATE_BODY
  const canSave =
    Boolean(name.trim()) &&
    Boolean(body.trim()) &&
    !nameTooLong &&
    !bodyTooLong &&
    !mutation.isPending
  const serverError = mutation.error ? formatError(mutation.error).message : null
  // 409: the account has a template with this name
  const nameTaken =
    (mutation.error as { response?: { status?: number } } | null)?.response
      ?.status === 409

  const save = () => {
    if (!canSave) return
    const values = { name: name.trim(), body }
    const done = (saved: MessageTemplate) => {
      toast({
        title: template ? 'Template updated' : 'Template saved',
        description: `"${saved.name}" is ready to use.`,
      })
      close()
    }
    if (template) update.mutate({ id: template.id, ...values }, { onSuccess: done })
    else create.mutate(values, { onSuccess: done })
  }

  // At the limit the dialog still opens, to say why and what to do next
  if (atLimit) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>Template limit reached</DialogTitle>
          <DialogDescription>{limitReachedText(count, limit, canUpgrade)}</DialogDescription>
        </DialogHeader>
        <DialogFooter className='gap-2'>
          <Button type='button' variant='outline' onClick={close}>
            Cancel
          </Button>
          {showManageLink && (
            <Button variant='outline' asChild>
              <Link href={TEMPLATES_PATH}>Manage templates</Link>
            </Button>
          )}
          {planLimit && canUpgrade && (
            <Button asChild>
              <Link href={BILLING_PATH}>Upgrade plan</Link>
            </Button>
          )}
        </DialogFooter>
      </>
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {template ? 'Edit template' : initialBody ? 'Save as template' : 'New template'}
        </DialogTitle>
        <DialogDescription>
          Use {'{{ name }}'} for a value that changes per message.{' '}
          {'{{ name | there }}'} uses there when name is empty. Quotes are optional.
        </DialogDescription>
      </DialogHeader>

      <form
        className='space-y-4'
        onSubmit={(e) => {
          e.preventDefault()
          // The dialog renders in a portal, but React still bubbles the
          // submit to the message form around the button
          e.stopPropagation()
          save()
        }}
      >
        <div className='space-y-1.5'>
          <div className='flex items-center justify-between'>
            <Label htmlFor='template-name'>Name</Label>
            <span
              className={cn(
                'text-xs tabular-nums text-muted-foreground',
                nameTooLong && 'text-destructive'
              )}
            >
              {countLabel(name.length, MAX_TEMPLATE_NAME)}
            </span>
          </div>
          <Input
            id='template-name'
            value={name}
            maxLength={MAX_TEMPLATE_NAME}
            placeholder='Order ready'
            autoFocus
            aria-invalid={nameTaken || undefined}
            onChange={(e) => {
              setName(e.target.value)
              if (mutation.error) mutation.reset()
            }}
          />
          {nameTaken && (
            <p className='text-sm text-destructive'>
              You already have a template with this name. Choose another name.
            </p>
          )}
        </div>

        <div className='space-y-1.5'>
          <div className='flex items-center justify-between'>
            <Label htmlFor='template-body'>Message</Label>
            <span
              className={cn(
                'text-xs tabular-nums text-muted-foreground',
                bodyTooLong && 'text-destructive'
              )}
            >
              {countLabel(body.length, MAX_TEMPLATE_BODY)}
            </span>
          </div>
          <Textarea
            id='template-body'
            value={body}
            maxLength={bodyTooLong ? undefined : MAX_TEMPLATE_BODY}
            rows={6}
            placeholder='Hi {{ name }}, your order is ready.'
            onChange={(e) => {
              setBody(e.target.value)
              if (mutation.error) mutation.reset()
            }}
          />
          {bodyTooLong && (
            <p className='text-sm text-destructive'>
              A template holds up to {MAX_TEMPLATE_BODY.toLocaleString('en-US')}{' '}
              characters. Shorten the message to save it.
            </p>
          )}
        </div>

        {serverError && !nameTaken && (
          <p role='alert' className='text-sm text-destructive'>
            Could not save. {serverError}
          </p>
        )}

        <DialogFooter>
          <Button type='button' variant='outline' onClick={close}>
            Cancel
          </Button>
          <Button type='submit' disabled={!canSave}>
            {mutation.isPending && <Spinner size='sm' className='mr-2' color='white' />}
            {mutation.isPending ? 'Saving...' : template ? 'Save changes' : 'Save template'}
          </Button>
        </DialogFooter>
      </form>
    </>
  )
}
