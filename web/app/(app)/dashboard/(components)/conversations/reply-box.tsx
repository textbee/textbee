'use client'

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import Link from 'next/link'
import { ChevronDown, Send, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { RateLimitError } from '@/components/shared/rate-limit-error'
import { useSendSms, type Device, type MessageTemplate } from '@/lib/api'
import { encodingLabel, getSegmentInfo, partsLabel } from '@/lib/sms'
import { formatDeviceName } from '@/lib/utils'
import { formatError } from '@/lib/utils/errorHandler'
import { DeviceSendHint, sendHintId } from '../devices/no-push'
import { SimPicker } from '../sim-picker'
import TemplatePicker from '../templates/template-picker'
import SaveAsTemplateButton from '../templates/save-as-template-button'
import {
  templateSendFields,
  templateSentText,
  unfilledVariablesText,
} from '../templates/template-send'
import { MAX_REPLY_LENGTH, type ReplyChoice } from './conversation-view'

type Choice = ReplyChoice & { simSubscriptionId?: number }

type ReplyBoxProps = {
  // The number the reply goes to
  address: string
  devices: Device[]
  // Device and SIM of the last message with this contact
  defaults: ReplyChoice
  // False until the thread loads: the default device comes from it
  ready: boolean
  onSent: () => void
}

function simText(choice: Choice): string {
  if (choice.simSlotIndex !== undefined) return `SIM ${choice.simSlotIndex + 1}`
  if (choice.simSubscriptionId !== undefined) {
    return Number.isNaN(choice.simSubscriptionId)
      ? 'SIM ID'
      : `SIM ID ${choice.simSubscriptionId}`
  }
  return 'Default SIM'
}

// Give it a key per contact, so the text and the device choice reset
export default function ReplyBox({
  address,
  devices,
  defaults,
  ready,
  onSent,
}: ReplyBoxProps) {
  const [text, setText] = useState('')
  // The template last copied in, until the reply is sent
  const [template, setTemplate] = useState<MessageTemplate | null>(null)
  // Null until the user picks: until then the reply follows the defaults,
  // which arrive after the thread loads
  const [picked, setPicked] = useState<Choice | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { mutate: sendSms, isPending, error, reset } = useSendSms()

  const choice: Choice = picked ?? defaults
  const device = devices.find((d) => d._id === choice.deviceId)
  const sentText = templateSentText(template, text)
  const segments = getSegmentInfo(sentText)
  const unfilled = unfilledVariablesText(template, text)
  const simInvalid =
    choice.simSubscriptionId !== undefined && Number.isNaN(choice.simSubscriptionId)
  const canSend =
    ready &&
    Boolean(sentText.trim()) &&
    Boolean(device?.enabled) &&
    !simInvalid &&
    !unfilled &&
    !isPending
  const formatted = error ? formatError(error) : null

  // Grows with the text from two lines up to max-h-40, then scrolls
  useLayoutEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`
  }, [text])

  const send = () => {
    if (!canSend || !choice.deviceId) return
    sendSms(
      {
        deviceId: choice.deviceId,
        recipients: [address],
        ...templateSendFields(template, text),
        ...(choice.simSlotIndex !== undefined && { simSlotIndex: choice.simSlotIndex }),
        ...(choice.simSubscriptionId !== undefined && {
          simSubscriptionId: choice.simSubscriptionId,
        }),
      },
      {
        onSuccess: () => {
          setText('')
          setTemplate(null)
          onSent()
        },
      }
    )
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      send()
    }
  }

  return (
    <form
      className='space-y-2 border-t border-border bg-card p-3'
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
    >
      {formatted &&
        (formatted.isRateLimit ? (
          <RateLimitError errorData={formatted.rateLimitData} variant='alert' />
        ) : (
          <p role='alert' className='text-sm text-destructive'>
            Could not send. {formatted.message}
          </p>
        ))}

      <div className='flex items-center justify-between gap-2'>
        <Label htmlFor='reply-message' className='sr-only'>
          Reply to {address}
        </Label>
        <div className='-ml-2 flex items-center gap-1'>
          <TemplatePicker
            onPick={(chosen) => {
              setText(chosen.body.slice(0, MAX_REPLY_LENGTH))
              setTemplate(chosen)
              if (error) reset()
              textareaRef.current?.focus()
            }}
          />
          <SaveAsTemplateButton text={text} />
        </div>
      </div>
      <Textarea
        ref={textareaRef}
        id='reply-message'
        placeholder='Type a reply'
        rows={2}
        maxLength={MAX_REPLY_LENGTH}
        className='max-h-40 min-h-[3.5rem] resize-none'
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          if (error) reset()
        }}
        onKeyDown={onKeyDown}
      />

      {/* Device, SIM and count on the left, Send on the right. On narrow
          screens the count wraps under the picker. */}
      <div className='flex items-center gap-2'>
        <div className='flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5'>
          <Popover open={pickerOpen} onOpenChange={setPickerOpen}>
            <PopoverTrigger asChild>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-7 min-w-0 max-w-full gap-1.5 px-2 text-xs text-muted-foreground'
                aria-describedby={sendHintId('reply-device-hint', device)}
                aria-label={`Send from ${device ? formatDeviceName(device) : 'no device'}, ${simText(choice)}. Change`}
              >
                <Smartphone className='h-3.5 w-3.5 shrink-0' aria-hidden />
                <span className='truncate'>
                  {device ? formatDeviceName(device) : 'Choose a device'}
                </span>
                <span aria-hidden>·</span>
                <span className='shrink-0'>{simText(choice)}</span>
                <ChevronDown className='h-3.5 w-3.5 shrink-0' aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent align='start' className='w-80 space-y-4 p-3'>
              <div className='space-y-1.5'>
                <Label htmlFor='reply-device'>Send from</Label>
                <Select
                  value={choice.deviceId ?? ''}
                  onValueChange={(deviceId) =>
                    // A SIM choice belongs to one device
                    setPicked({ deviceId })
                  }
                >
                  <SelectTrigger id='reply-device'>
                    <SelectValue placeholder='Select a device' />
                  </SelectTrigger>
                  <SelectContent>
                    {devices.map((d) => (
                      <SelectItem key={d._id} value={d._id} disabled={!d.enabled}>
                        {formatDeviceName(d)}
                        {!d.enabled ? ' (disabled)' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {device && (
                <SimPicker
                  key={device._id}
                  id='reply-sim'
                  device={device}
                  slotIndex={choice.simSlotIndex}
                  subscriptionId={choice.simSubscriptionId}
                  onChange={(next) => setPicked({ deviceId: device._id, ...next })}
                />
              )}
            </PopoverContent>
          </Popover>

          <span className='shrink-0 whitespace-nowrap text-xs text-muted-foreground'>
            {segments.length} characters, {partsLabel(segments)}
            <span className='hidden sm:inline'> ({encodingLabel(segments)})</span>
          </span>
        </div>

        <Button type='submit' size='sm' className='shrink-0' disabled={!canSend}>
          {isPending ? (
            <Spinner size='sm' className='mr-1' color='white' />
          ) : (
            <Send className='h-4 w-4' />
          )}
          {isPending ? 'Sending...' : 'Send'}
        </Button>
      </div>

      <DeviceSendHint id='reply-device-hint' device={device} />
      {unfilled && <p className='text-xs text-destructive'>{unfilled}</p>}
      {segments.length >= MAX_REPLY_LENGTH && (
        <p className='text-xs text-warning'>Maximum {MAX_REPLY_LENGTH} characters.</p>
      )}
      {ready && !device?.enabled && (
        <p className='text-xs text-muted-foreground'>
          {device
            ? 'This device is turned off. Choose another device to reply.'
            : 'No device can send. '}
          {!device && (
            <Link href='/dashboard' className='text-primary underline-offset-2 hover:underline'>
              Manage devices
            </Link>
          )}
        </p>
      )}
      {/* The picker shows its own error while it is open */}
      {simInvalid && !pickerOpen && (
        <p className='text-xs text-destructive'>
          Enter a valid SIM ID, or choose SIM 1, SIM 2 or Default.
        </p>
      )}
    </form>
  )
}
