'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Spinner } from '@/components/ui/spinner'
import { useForm, Controller, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { sendSmsSchema, type SendSmsFormData } from '@/lib/schemas'
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  MessageSquare,
  Send,
  ShieldAlert,
} from 'lucide-react'
import { formatError } from '@/lib/utils/errorHandler'
import { RateLimitError } from '@/components/shared/rate-limit-error'
import { formatDeviceName } from '@/lib/utils'
import {
  useDevices,
  useSendSms,
  useSmsPermissionFastPoll,
  type MessageTemplate,
  type SendSmsPayload,
} from '@/lib/api'
import { smsPermissionGuideUrl } from '@/config/external-links'
import { encodingLabel, getSegmentInfo, partsLabel } from '@/lib/sms'
import RecipientInput from './recipient-input'
import { DeviceSendHint, sendHintId } from '../devices/no-push'
import { SimPicker } from '../sim-picker'
import {
  extractTemplateVariables,
  renderTemplate,
  variableDefaults,
} from '../bulk-send/bulk-csv'
import TemplatePicker from '../templates/template-picker'
import SaveAsTemplateButton from '../templates/save-as-template-button'

// Same cap as the message box
const MAX_MESSAGE_LENGTH = 1600
// Most values POST /gateway/send-sms takes in variables
const MAX_SENT_VARIABLES = 100

export default function SendSms() {
  // Typed hook rather than a raw useQuery(['devices']) reading devices.data:
  // that shared cache key with a different unwrapped shape is what caused the
  // devices?.filter crash previously.
  const { data: devices, isPending: devicesPending } = useDevices()
  const {
    mutate: sendSms,
    isPending: isSendingSms,
    error: sendSmsError,
    isSuccess,
    reset: resetSend,
  } = useSendSms()
  const { start: startFastPoll, sendFailedForPermission } =
    useSmsPermissionFastPoll()
  // Kept so "Send again" can resubmit after the form resets.
  const [lastSent, setLastSent] = useState<SendSmsPayload | null>(null)
  // The template last copied into the message, and its variable values
  const [picked, setPicked] = useState<MessageTemplate | null>(null)
  const [vars, setVars] = useState<Record<string, string>>({})

  const {
    control,
    register,
    handleSubmit,
    setValue,
    clearErrors,
    reset,
    formState: { errors },
  } = useForm<SendSmsFormData>({
    resolver: zodResolver(sendSmsSchema),
    defaultValues: { deviceId: undefined, recipients: [], message: '' },
  })

  const recipients = useWatch({ control, name: 'recipients' }) ?? []
  const message = useWatch({ control, name: 'message' }) ?? ''
  const selectedDeviceId = useWatch({ control, name: 'deviceId' })
  const simSlotIndex = useWatch({ control, name: 'simSlotIndex' })

  const enabledDevices = devices?.filter((device) => device.enabled) ?? []
  // A primitive, so the effect below does not re-run on every render just
  // because filter() returns a new array.
  const soleDeviceId =
    enabledDevices.length === 1 ? enabledDevices[0]._id : undefined
  const preselectedDeviceId =
    enabledDevices.find((d) => d.isDefault)?._id ?? soleDeviceId

  // Preselect the default device, or the only usable one, once devices have
  // loaded. This used to be computed in defaultValues, which react-hook-form
  // reads once on mount while the query is still pending, so the auto-select
  // never actually happened.
  useEffect(() => {
    if (!selectedDeviceId && preselectedDeviceId) {
      setValue('deviceId', preselectedDeviceId)
    }
  }, [selectedDeviceId, preselectedDeviceId, setValue])

  const selectedDevice = devices?.find((d) => d._id === selectedDeviceId)

  // One input per variable, only for text that came from a template
  const variables = picked ? extractTemplateVariables(message) : []
  const defaults = variables.length ? variableDefaults(message) : {}
  // Template text is always filled in: {{ }} or {{ | x }} has no input but
  // still changes the text the server sends
  const finalMessage = picked ? renderTemplate(message, vars) : message
  const finalTooLong = finalMessage.length > MAX_MESSAGE_LENGTH
  const segments = getSegmentInfo(finalMessage)

  const pickTemplate = (template: MessageTemplate) => {
    setPicked(template)
    setVars({})
    setValue('message', template.body, { shouldValidate: Boolean(errors.message) })
  }

  // resend: what "Send again" sends. The text as filled in, so a template
  // edited or deleted since then cannot change or fail it.
  const send = (payload: SendSmsPayload, resend: SendSmsPayload = payload) => {
    // Before the send, so the baseline is the state the send starts from.
    startFastPoll()
    sendSms(payload, {
      onSuccess: () => {
        setLastSent(resend)
        setPicked(null)
        setVars({})
        // Reset so the next message starts clean, keeping the chosen device
        // and SIM: dropping the SIM would send the next one from the default.
        reset({
          deviceId: payload.deviceId,
          simSlotIndex: payload.simSlotIndex,
          simSubscriptionId: payload.simSubscriptionId,
          recipients: [],
          message: '',
        })
      },
    })
  }

  const onSubmit = ({ message: text, ...rest }: SendSmsFormData) => {
    if (finalTooLong) return
    // An unchanged template is filled in by the server, which counts the
    // use. The API takes at most 100 values, so a template with more
    // variables goes as filled-in text.
    if (picked && text === picked.body && variables.length <= MAX_SENT_VARIABLES) {
      const sentVars = Object.fromEntries(
        variables.filter((name) => Object.hasOwn(vars, name)).map((name) => [name, vars[name]])
      )
      send(
        { ...rest, templateId: picked.id, variables: sentVars },
        { ...rest, message: renderTemplate(text, vars) }
      )
    } else {
      send({ ...rest, message: picked ? renderTemplate(text, vars) : text })
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className='flex items-center gap-2'>
          <MessageSquare className='h-5 w-5 text-primary' />
          <CardTitle>Send SMS</CardTitle>
        </div>
        <CardDescription>
          Send a message from one of your connected devices.
        </CardDescription>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit(onSubmit)} className='space-y-5'>
          <div className='space-y-1.5'>
            <Label htmlFor='sms-device'>Send from</Label>
            <Controller
              name='deviceId'
              control={control}
              render={({ field }) => (
                <Select
                  onValueChange={(value) => {
                    field.onChange(value)
                    // A SIM choice belongs to one phone
                    setValue('simSlotIndex', undefined)
                    setValue('simSubscriptionId', undefined)
                    clearErrors(['simSlotIndex', 'simSubscriptionId'])
                  }}
                  value={field.value ?? ''}
                >
                  <SelectTrigger
                    id='sms-device'
                    aria-describedby={sendHintId('sms-device-hint', selectedDevice)}
                  >
                    <SelectValue
                      placeholder={
                        devicesPending ? 'Loading devices...' : 'Select a device'
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {devices?.map((device) => (
                      <SelectItem
                        key={device._id}
                        value={device._id}
                        disabled={!device.enabled}
                      >
                        {formatDeviceName(device)}
                        {!device.enabled
                          ? ' (disabled)'
                          : device.isDefault
                            ? ' (default)'
                            : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {errors.deviceId && (
              <p className='text-sm text-destructive'>
                {errors.deviceId.message}
              </p>
            )}
            <DeviceSendHint id='sms-device-hint' device={selectedDevice} />
          </div>

          {/* On the device ID, not the device, so a set value never hides
              if the device drops out of a refetch */}
          {selectedDeviceId && (
            <Controller
              name='simSubscriptionId'
              control={control}
              render={({ field }) => (
                <SimPicker
                  key={selectedDeviceId}
                  ref={field.ref}
                  id='sms-sim'
                  device={selectedDevice}
                  slotIndex={simSlotIndex}
                  subscriptionId={field.value}
                  onChange={(next) => {
                    setValue('simSlotIndex', next.simSlotIndex)
                    field.onChange(next.simSubscriptionId)
                  }}
                  error={errors.simSubscriptionId?.message}
                />
              )}
            />
          )}

          <Controller
            name='recipients'
            control={control}
            render={({ field }) => (
              <RecipientInput
                recipients={field.value ?? []}
                onChange={field.onChange}
                error={
                  errors.recipients?.message ??
                  errors.recipients?.root?.message ??
                  (Array.isArray(errors.recipients)
                    ? errors.recipients.find(Boolean)?.message
                    : undefined)
                }
              />
            )}
          />

          <div className='space-y-1.5'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <Label htmlFor='sms-message'>Message</Label>
              <div className='flex items-center gap-1'>
                <TemplatePicker onPick={pickTemplate} />
                <SaveAsTemplateButton text={message} />
              </div>
            </div>
            <Textarea
              id='sms-message'
              placeholder='Type your message'
              rows={5}
              maxLength={MAX_MESSAGE_LENGTH}
              {...register('message')}
            />
            <div className='flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground'>
              <span>
                {segments.length} characters, {partsLabel(segments)} ({encodingLabel(segments)})
              </span>
              {segments.segments > 1 && (
                <span className='text-warning'>
                  A message over {segments.perSegment} characters takes more than 1 SMS part
                </span>
              )}
            </div>
            {errors.message && (
              <p className='text-sm text-destructive'>
                {errors.message.message}
              </p>
            )}
          </div>

          {variables.length > 0 && (
            <div className='space-y-3 rounded-lg border border-border bg-muted/30 p-3'>
              <p className='text-xs font-medium text-muted-foreground'>
                Fill in the template. An empty value uses its default, or sends as empty text.
              </p>
              <div className='grid gap-3 sm:grid-cols-2'>
                {variables.map((name) => (
                  <div key={name} className='space-y-1'>
                    <Label htmlFor={`sms-var-${name}`} className='font-mono text-xs'>
                      {name}
                    </Label>
                    <Input
                      id={`sms-var-${name}`}
                      value={Object.hasOwn(vars, name) ? vars[name] : ''}
                      placeholder={defaults[name]}
                      maxLength={MAX_MESSAGE_LENGTH}
                      onChange={(e) =>
                        setVars((current) => ({ ...current, [name]: e.target.value }))
                      }
                    />
                  </div>
                ))}
              </div>
              <div className='space-y-1'>
                <p className='text-xs font-medium text-muted-foreground'>Preview</p>
                <p className='whitespace-pre-wrap break-words text-sm'>{finalMessage}</p>
              </div>
              {finalTooLong && (
                <p className='text-sm text-destructive'>
                  With these values the message is over {MAX_MESSAGE_LENGTH}{' '}
                  characters. Shorten a value or the message.
                </p>
              )}
            </div>
          )}

          {sendSmsError &&
            (() => {
              const formatted = formatError(sendSmsError)
              if (formatted.isRateLimit) {
                return (
                  <RateLimitError
                    errorData={formatted.rateLimitData}
                    variant='alert'
                  />
                )
              }
              return (
                <Alert variant='destructive'>
                  <AlertCircle className='h-4 w-4' />
                  <AlertTitle>Could not send</AlertTitle>
                  <AlertDescription>{formatted.message}</AlertDescription>
                </Alert>
              )
            })()}

          {isSuccess && !sendFailedForPermission && (
            <Alert>
              <CheckCircle2 className='h-4 w-4' />
              <AlertTitle>Message sent</AlertTitle>
              <AlertDescription>
                Delivery status appears in your message history.
              </AlertDescription>
            </Alert>
          )}

          <Button
            type='submit'
            className='w-full'
            // Also disabled while devices load: submitting first showed
            // "Required" on the device field, which then auto-filled a moment
            // later, leaving a stale error next to a populated field.
            disabled={isSendingSms || devicesPending || finalTooLong}
            onClick={() => {
              // Clear a previous result so the alert reflects this attempt.
              if (isSuccess || sendSmsError) resetSend()
            }}
          >
            {isSendingSms ? (
              <>
                <Spinner size='sm' className='mr-2' color='white' />
                Sending...
              </>
            ) : (
              <>
                <Send className='h-4 w-4' />
                {recipients.length > 1
                  ? `Send to ${recipients.length} recipients`
                  : 'Send message'}
              </>
            )}
          </Button>
        </form>

        {sendFailedForPermission && !isSendingSms && (
          <Alert variant='destructive' className='mt-5'>
            <ShieldAlert className='h-4 w-4' />
            <AlertTitle>
              This message failed: the textbee app on your phone does not have
              the SMS permission.
            </AlertTitle>
            <AlertDescription>
              <ol className='mt-2 list-decimal space-y-1 pl-4'>
                <li>
                  On the phone open Settings &gt; Apps &gt; textbee &gt;
                  Permissions.
                </li>
                <li>
                  On Android 15 and newer, tap the menu (⋮) and choose Allow
                  restricted settings.
                </li>
                <li>Set SMS to Allow.</li>
              </ol>
              <div className='mt-3 flex flex-wrap gap-2'>
                <Button variant='default' size='sm' asChild>
                  <Link
                    href={smsPermissionGuideUrl('send_form')}
                    target='_blank'
                    rel='noopener noreferrer'
                  >
                    <BookOpen className='h-4 w-4' />
                    Show me how
                  </Link>
                </Button>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  disabled={!lastSent}
                  onClick={() => lastSent && send(lastSent)}
                >
                  <Send className='h-4 w-4' />
                  Send again
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
      </CardContent>
    </Card>
  )
}
