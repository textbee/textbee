'use client'

import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
} from 'react'
import { Input } from '@/components/ui/input'
import {
  CODE_LENGTH,
  CONFUSABLE_TEXT,
  LINK_REFUSED_TEXT,
  codeCharsFrom,
  codeFromLink,
  formatCodeChars,
} from '@/lib/device-link'
import { cn } from '@/lib/utils'

type CodeInputProps = {
  id: string
  // The code characters, without the hyphen
  chars: string
  // fromLink: the code came from a pasted link, not from typing
  onChars: (chars: string, fromLink: boolean) => void
  // False: a pasted link is refused, and only a typed or pasted code counts
  acceptLinks?: boolean
  invalid?: boolean
  // Ids of the error or help texts the parent shows for this field
  describedBy?: string
  readOnly?: boolean
  placeholder?: string
  className?: string
}

// A main button that waits for something, such as a complete code or a choice:
// grey, so it does not read as a button that is loading or broken
export const waitingButtonClass =
  'disabled:bg-muted disabled:text-muted-foreground disabled:opacity-100 disabled:shadow-none'

// The caret in the shown value after n code characters: past the hyphen
// once there are four
function caretAfter(count: number, chars: string): number {
  return count >= 4 && chars.length >= 4 ? count + 1 : count
}

/**
 * The field for the code the textbee app shows. It keeps only the code's
 * alphabet in upper case, at most 8 characters, and shows the hyphen by
 * itself after the fourth. A pasted code gives its code, and so does a
 * pasted link unless acceptLinks is false.
 */
const CodeInput = forwardRef<HTMLInputElement, CodeInputProps>(
  function CodeInput(
    {
      id,
      chars,
      onChars,
      acceptLinks = true,
      invalid = false,
      describedBy,
      readOnly = false,
      // The shape of a code, not an example: a real looking code reads as filled in
      placeholder = 'XXXX-XXXX',
      className,
    },
    ref
  ) {
    const inputRef = useRef<HTMLInputElement>(null)
    useImperativeHandle(ref, () => inputRef.current as HTMLInputElement)
    const pendingCaret = useRef<number | null>(null)
    // Every edit renders again, also when the code stays the same, so the
    // field never keeps a character it should drop
    const [, rerender] = useReducer((count: number) => count + 1, 0)
    const [confusable, setConfusable] = useState(false)
    const [linkRefused, setLinkRefused] = useState(false)
    // The raw value while a keyboard composes text. It is formatted when
    // the composition ends, as some keyboards repeat or lose characters if
    // the value changes under them; the code itself is reported at once.
    const [draft, setDraft] = useState<string | null>(null)
    const composing = useRef(false)
    // The last edit the browser announced, and whether it replaced a
    // selection; null when the keyboard announced none
    const announced = useRef<{ type: string; ranged: boolean } | null>(null)
    const hintId = useId()
    const shown = formatCodeChars(chars)

    useLayoutEffect(() => {
      const input = inputRef.current
      const caret = pendingCaret.current
      if (!input || caret === null) return
      pendingCaret.current = null
      if (document.activeElement === input) input.setSelectionRange(caret, caret)
    })

    // caret is the place in the shown value; by default after `before`
    // code characters
    const apply = (
      next: string,
      before: number,
      dropped: boolean,
      caret = caretAfter(Math.min(before, next.length), next),
      fromLink = false
    ) => {
      setConfusable(dropped)
      setLinkRefused(false)
      pendingCaret.current = caret
      rerender()
      onChars(next, fromLink)
    }

    // The hyphen is not a character of the code: deleting it deletes the
    // code character before it
    const deleteBeforeHyphen = () =>
      apply(chars.slice(0, 3) + chars.slice(4), 3, false)

    // A raw value with the caret at rawCaret, as typing or pasting left it
    const applyRaw = (raw: string, rawCaret: number) => {
      const isLink = codeFromLink(raw) !== null
      if (isLink && !acceptLinks) {
        // The field keeps the code it had and says why
        setLinkRefused(true)
        rerender()
        return
      }
      const { chars: next, droppedConfusable } = codeCharsFrom(raw)
      // A link gives its whole code; the caret goes to the end
      const before = isLink
        ? next.length
        : codeCharsFrom(raw.slice(0, rawCaret)).chars.length
      apply(next, before, droppedConfusable, undefined, isLink)
    }

    const onChange = (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.target
      const raw = input.value
      const before = draft ?? shown
      const edit = announced.current
      announced.current = null
      if (before[4] === '-' && raw === before.slice(0, 4) + before.slice(5)) {
        setDraft(null)
        // Only the selected hyphen was cut or deleted: the code stays
        if (edit && (edit.ranged || edit.type === 'deleteByCut')) {
          apply(chars, 4, false, 4)
          return
        }
        // A Backspace the keyboard did not report as one, as many phone
        // keyboards do
        deleteBeforeHyphen()
        return
      }
      if (composing.current) {
        setDraft(raw)
        // A refused link never reaches the parent, also while composing
        if (acceptLinks || codeFromLink(raw) === null) {
          onChars(codeCharsFrom(raw).chars, false)
        }
        return
      }
      applyRaw(raw, input.selectionStart ?? raw.length)
    }

    // Deleting next to the hyphen, read from the input type, which phone
    // keyboards report even when the key itself is unknown. A keyboard
    // that does not send it is caught in onChange.
    useEffect(() => {
      const input = inputRef.current
      if (!input) return
      const onBeforeInput = (event: InputEvent) => {
        announced.current = {
          type: event.inputType,
          ranged: input.selectionStart !== input.selectionEnd,
        }
        // A deletion that cannot be stopped is left to onChange
        if (readOnly || event.isComposing || !event.cancelable) return
        const start = input.selectionStart
        if (start === null || start !== input.selectionEnd) return
        if (
          event.inputType === 'deleteContentBackward' &&
          input.value[start - 1] === '-'
        ) {
          event.preventDefault()
          deleteBeforeHyphen()
        } else if (
          event.inputType === 'deleteContentForward' &&
          input.value[start] === '-'
        ) {
          // The 5th character goes; the caret stays before the hyphen
          event.preventDefault()
          apply(chars.slice(0, 4) + chars.slice(5), 4, false, 4)
        }
      }
      input.addEventListener('beforeinput', onBeforeInput)
      return () => input.removeEventListener('beforeinput', onBeforeInput)
    })

    // The field is short, so a pasted link would be cut before onChange
    // sees it; a paste is read here instead
    const onPaste = (event: ClipboardEvent<HTMLInputElement>) => {
      if (readOnly) return
      const text = event.clipboardData.getData('text')
      if (!text) return
      event.preventDefault()
      const input = event.currentTarget
      const start = input.selectionStart ?? input.value.length
      const end = input.selectionEnd ?? start
      // A link, or a whole code on its own, replaces what the field holds
      if (
        codeFromLink(text) !== null ||
        codeCharsFrom(text).chars.length === CODE_LENGTH
      ) {
        applyRaw(text, text.length)
        return
      }
      const raw = input.value.slice(0, start) + text + input.value.slice(end)
      applyRaw(raw, start + text.length)
    }

    const described = [describedBy, confusable || linkRefused ? hintId : undefined]
      .filter(Boolean)
      .join(' ')

    return (
      <>
        <Input
          ref={inputRef}
          id={id}
          value={draft ?? shown}
          onChange={onChange}
          onPaste={onPaste}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={(event) => {
            composing.current = false
            setDraft(null)
            const input = event.currentTarget
            applyRaw(input.value, input.selectionStart ?? input.value.length)
          }}
          readOnly={readOnly}
          // An empty field with an error shows no placeholder, which could
          // read as the code that was refused
          placeholder={invalid ? undefined : placeholder}
          autoComplete='one-time-code'
          autoCapitalize='characters'
          autoCorrect='off'
          spellCheck={false}
          inputMode='text'
          maxLength={9}
          aria-invalid={invalid}
          aria-describedby={described || undefined}
          data-clarity-mask='true'
          // Large, monospaced and centred wherever a code is typed,
          // with a typed code darker and heavier than the placeholder
          className={cn(
            'h-14 border-foreground/20 text-center font-mono text-xl font-medium uppercase tracking-[0.2em] sm:h-12 sm:text-lg',
            'placeholder:font-normal placeholder:text-muted-foreground/75',
            'aria-[invalid=true]:border-destructive/60 aria-[invalid=true]:focus-visible:ring-destructive/20',
            className
          )}
        />
        {(confusable || linkRefused) && (
          <p id={hintId} className='text-xs text-muted-foreground'>
            {linkRefused ? LINK_REFUSED_TEXT : CONFUSABLE_TEXT}
          </p>
        )}
      </>
    )
  }
)

export default CodeInput
