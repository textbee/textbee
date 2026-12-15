'use client'

import { useState } from 'react'
import Link from 'next/link'
import { FileText, Pencil, PlusCircle, Trash2 } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import ErrorState from '@/components/shared/error-state'
import RelativeTime from '@/components/shared/relative-time'
import { useToast } from '@/hooks/use-toast'
import { Spinner } from '@/components/ui/spinner'
import {
  useBillingPlans,
  useDeleteMessageTemplate,
  useMessageTemplatePages,
  useSubscription,
  type MessageTemplate,
} from '@/lib/api'
import { apiErrorMessage } from '@/lib/utils/errorHandler'
import TemplateFormDialog from './template-form-dialog'
import {
  BILLING_PATH,
  EMPTY_TEMPLATES_TEXT,
  limitReachedText,
  templateCap,
  templateCountLabel,
  templateUpgradeAvailable,
  TEMPLATES_PAGE_SIZE,
  usageLabel,
} from './template-limits'

function TemplateRowSkeleton() {
  return (
    <div className='space-y-2 px-4 py-3'>
      <Skeleton className='h-4 w-40' />
      <Skeleton className='h-4 w-full' />
      <Skeleton className='h-3 w-24' />
    </div>
  )
}

export default function MessageTemplates() {
  const { toast } = useToast()
  const {
    data: pages,
    isPending,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useMessageTemplatePages({ limit: TEMPLATES_PAGE_SIZE })
  const templates = pages?.pages.flatMap((page) => page.data) ?? []
  const { mutate: deleteTemplate, isPending: deleting } = useDeleteMessageTemplate()
  // undefined: closed. null: a new template. A template: edit it.
  const [editing, setEditing] = useState<MessageTemplate | null | undefined>()
  const [deletingTemplate, setDeletingTemplate] = useState<MessageTemplate | null>(null)

  const { data: subscription } = useSubscription()
  const { data: plans } = useBillingPlans()
  const limit = subscription?.usage?.templateLimit
  const { cap, planLimit } = templateCap(limit)
  // Upgrade only when a bigger plan allows more templates; else support text
  const canUpgrade = templateUpgradeAvailable(subscription, plans, limit)
  const count = pages?.pages[0]?.meta?.total ?? templates.length
  // Templates over the limit after a plan change keep working. Only a new
  // one is refused, so New template stays on and its dialog says why.
  const atLimit = !isPending && !error && count >= cap

  const confirmDelete = () => {
    if (!deletingTemplate) return
    deleteTemplate(deletingTemplate.id, {
      onSuccess: () => {
        toast({ title: 'Template deleted', description: `"${deletingTemplate.name}" was deleted.` })
        setDeletingTemplate(null)
      },
      onError: (e) =>
        toast({
          title: 'Could not delete the template',
          description: apiErrorMessage(e) || 'Try again.',
          variant: 'destructive',
        }),
    })
  }

  return (
    <Card>
      <CardHeader>
        <div className='flex flex-wrap items-start justify-between gap-3'>
          <div className='space-y-1.5'>
            <div className='flex items-center gap-2'>
              <FileText className='h-5 w-5 text-primary' />
              <CardTitle>Templates</CardTitle>
            </div>
            <CardDescription>
              Saved messages to reuse on the Send, Bulk Send and Conversations tabs.
              {!isPending && !error && ` ${templateCountLabel(count, limit)}.`}
            </CardDescription>
          </div>
          <Button
            size='sm'
            disabled={isPending || Boolean(error)}
            onClick={() => setEditing(null)}
          >
            <PlusCircle className='h-4 w-4' />
            New template
          </Button>
        </div>
      </CardHeader>

      <CardContent className='space-y-4'>
        {atLimit && (
          <Alert>
            <AlertDescription className='flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between'>
              <span>{limitReachedText(count, limit, canUpgrade)}</span>
              {planLimit && canUpgrade && (
                <Button size='sm' variant='outline' asChild className='shrink-0'>
                  <Link href={BILLING_PATH}>Upgrade plan</Link>
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}

        {isPending ? (
          <div className='divide-y divide-border rounded-lg border border-border'>
            <TemplateRowSkeleton />
            <TemplateRowSkeleton />
            <TemplateRowSkeleton />
          </div>
        ) : error ? (
          <ErrorState
            error={error}
            title='Could not load templates'
            onRetry={() => void refetch()}
          />
        ) : count === 0 ? (
          <div className='flex flex-col items-center gap-3 py-12 text-center'>
            <div className='rounded-full bg-muted p-3'>
              <FileText className='h-6 w-6 text-muted-foreground' />
            </div>
            <p className='text-sm text-muted-foreground'>{EMPTY_TEMPLATES_TEXT}</p>
            <Button size='sm' variant='outline' onClick={() => setEditing(null)}>
              <PlusCircle className='h-4 w-4' />
              New template
            </Button>
          </div>
        ) : (
          <ul className='divide-y divide-border rounded-lg border border-border'>
            {templates.map((template) => (
              <li key={template.id} className='flex items-start gap-3 px-4 py-3'>
                <div className='min-w-0 flex-1 space-y-1'>
                  <p className='truncate text-sm font-medium'>{template.name}</p>
                  <p className='line-clamp-2 whitespace-pre-wrap break-words text-sm text-muted-foreground'>
                    {template.body}
                  </p>
                  {template.variables.length > 0 && (
                    <div className='flex flex-wrap gap-1'>
                      {template.variables.map((name) => (
                        <Badge key={name} variant='outline' className='font-mono text-[11px]'>
                          {`{{ ${name} }}`}
                        </Badge>
                      ))}
                    </div>
                  )}
                  <p className='text-xs text-muted-foreground'>
                    {usageLabel(template.useCount)}
                    {template.lastUsedAt && (
                      <>
                        {', last '}
                        <RelativeTime value={template.lastUsedAt} />
                      </>
                    )}
                  </p>
                </div>
                <div className='flex shrink-0 items-center gap-1'>
                  <Button
                    variant='outline'
                    size='sm'
                    aria-label={`Edit ${template.name}`}
                    onClick={() => setEditing(template)}
                  >
                    <Pencil className='h-4 w-4' />
                  </Button>
                  <Button
                    variant='outline'
                    size='sm'
                    aria-label={`Delete ${template.name}`}
                    onClick={() => setDeletingTemplate(template)}
                  >
                    <Trash2 className='h-4 w-4 text-destructive' />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {hasNextPage && !error && (
          <div className='flex justify-center'>
            <Button
              variant='outline'
              size='sm'
              disabled={isFetchingNextPage}
              onClick={() => void fetchNextPage()}
            >
              {isFetchingNextPage && <Spinner size='sm' className='mr-2' />}
              {isFetchingNextPage ? 'Loading...' : 'Load more'}
            </Button>
          </div>
        )}
      </CardContent>

      <TemplateFormDialog
        open={editing !== undefined}
        onOpenChange={(open) => !open && setEditing(undefined)}
        template={editing ?? undefined}
        showManageLink={false}
      />

      <AlertDialog
        open={deletingTemplate !== null}
        onOpenChange={(open) => !open && setDeletingTemplate(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete template</AlertDialogTitle>
            <AlertDialogDescription>
              Delete &quot;{deletingTemplate?.name}&quot;? Messages already sent
              with it do not change.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                confirmDelete()
              }}
              disabled={deleting}
              className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              {deleting ? 'Deleting...' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
