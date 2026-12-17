'use client'

import { useRef, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import type { Control, FieldValues, Path } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import {
  OWN_API_URL_MESSAGE,
  isN8nTestUrl,
  isOwnApiUrl,
  toN8nProductionUrl,
} from '@/lib/webhook-url'

interface WebhookUrlFieldProps<T extends FieldValues> {
  control: Control<T>
  name: Path<T>
}

// The delivery URL, with help for two addresses that do not receive messages.
export function WebhookUrlField<T extends FieldValues>({
  control,
  name,
}: WebhookUrlFieldProps<T>) {
  const [convertedUrl, setConvertedUrl] = useState<string>()
  const inputRef = useRef<HTMLInputElement | null>(null)

  return (
    <FormField
      control={control}
      name={name}
      render={({ field, fieldState }) => {
        const value: string = field.value ?? ''
        const isTest = isN8nTestUrl(value)

        return (
          <FormItem>
            <FormLabel>Delivery URL</FormLabel>
            <FormControl>
              <Input
                placeholder='https://api.example.com/webhooks'
                {...field}
                ref={(element) => {
                  field.ref(element)
                  inputRef.current = element
                }}
              />
            </FormControl>
            <div>
              <FormDescription>
                The URL where webhook notifications will be sent via POST
                requests
              </FormDescription>
              {/* Always rendered, so screen readers announce a new hint */}
              <div role='status'>
                {isTest && (
                  <Warning>
                    This looks like an n8n test address. It only works while you
                    are testing in the n8n editor. For live messages, use the
                    production address.
                  </Warning>
                )}
                {!isTest && value !== '' && value === convertedUrl && (
                  <p className='pt-2 text-[0.8rem] text-muted-foreground'>
                    Changed to the production address. Publish (activate) the
                    workflow in n8n, or it will not receive messages.
                  </p>
                )}
                {!fieldState.error && isOwnApiUrl(value) && (
                  <Warning>{OWN_API_URL_MESSAGE}</Warning>
                )}
              </div>
            </div>
            {isTest && (
              <Button
                type='button'
                variant='outline'
                size='sm'
                onClick={() => {
                  const next = toN8nProductionUrl(value)
                  setConvertedUrl(next)
                  field.onChange(next)
                  // This button goes away now, so keep the focus in the form
                  inputRef.current?.focus()
                }}
              >
                Use production address
              </Button>
            )}
            <FormMessage />
          </FormItem>
        )
      }}
    />
  )
}

function Warning({ children }: { children: React.ReactNode }) {
  return (
    <p className='flex gap-1.5 pt-2 text-[0.8rem] text-warning'>
      <AlertTriangle className='mt-0.5 h-3.5 w-3.5 shrink-0' aria-hidden />
      <span>{children}</span>
    </p>
  )
}
