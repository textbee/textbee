import { describe, expect, it } from 'vitest'
import { useState } from 'react'
import { act, fireEvent, render, screen, userEvent } from '@/test/render'
import CodeInput from './code-input'

function Harness({
  initial = '',
  acceptLinks,
}: {
  initial?: string
  acceptLinks?: boolean
}) {
  const [chars, setChars] = useState(initial)
  const [fromLink, setFromLink] = useState(false)
  return (
    <>
      <label htmlFor='code'>Code</label>
      <CodeInput
        id='code'
        chars={chars}
        onChars={(next, linked) => {
          setChars(next)
          setFromLink(linked)
        }}
        acceptLinks={acceptLinks}
      />
      <output data-testid='chars'>{chars}</output>
      <output data-testid='from-link'>{String(fromLink)}</output>
    </>
  )
}

const field = () => screen.getByLabelText('Code') as HTMLInputElement
const HINT = 'Codes do not use the letters O, I or L.'

describe('code field', () => {
  it('upper-cases and adds the hyphen by itself', async () => {
    render(<Harness />)
    await userEvent.type(field(), 'k7qx2m9p')
    expect(field()).toHaveValue('K7QX-2M9P')
    expect(screen.getByTestId('chars')).toHaveTextContent('K7QX2M9P')
  })

  it('shows the hyphen once four characters are in', async () => {
    render(<Harness />)
    await userEvent.type(field(), 'k7q')
    expect(field()).toHaveValue('K7Q')
    await userEvent.type(field(), 'x')
    expect(field()).toHaveValue('K7QX-')
  })

  it('ignores a typed hyphen', async () => {
    render(<Harness />)
    await userEvent.type(field(), 'K7QX-2M9P')
    expect(field()).toHaveValue('K7QX-2M9P')
  })

  it('keeps at most 8 characters of the code alphabet', async () => {
    render(<Harness />)
    // What a user typed on the live page: 14 characters, one of them 0
    await userEvent.type(field(), '7TR9098GGGJGFJ')
    expect(field()).toHaveValue('7TR9-98GG')
    expect(field().value.length).toBeLessThanOrEqual(9)
  })

  it('drops O, I and L with a short hint, and the hint goes on the next key', async () => {
    render(<Harness />)
    await userEvent.type(field(), 'o')
    expect(field()).toHaveValue('')
    expect(screen.getByText(HINT)).toBeInTheDocument()
    expect(field()).toHaveAccessibleDescription(HINT)
    await userEvent.type(field(), 'k')
    expect(field()).toHaveValue('K')
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })

  it('drops other characters without a hint', async () => {
    render(<Harness />)
    await userEvent.type(field(), '0 1#k')
    expect(field()).toHaveValue('K')
    expect(screen.queryByText(HINT)).not.toBeInTheDocument()
  })

  it.each([
    'k7qx 2m9p',
    'K7QX-2M9P',
    ' k7qx2m9p ',
    'https://app.textbee.dev/link-device?code=K7QX-2M9P',
    'app.textbee.dev/link-device?code=k7qx2m9p&x=1',
  ])('reads the code from the paste %j', async (text) => {
    render(<Harness />)
    await userEvent.click(field())
    await userEvent.paste(text)
    expect(field()).toHaveValue('K7QX-2M9P')
  })

  it('replaces a half-filled field with a whole pasted code', async () => {
    render(<Harness initial='K7Q' />)
    await userEvent.click(field())
    await userEvent.paste('K7QX2M9P')
    expect(field()).toHaveValue('K7QX-2M9P')
    expect(field().selectionStart).toBe(9)
  })

  it('inserts a part of a code at the caret', async () => {
    render(<Harness initial='K7Q' />)
    await userEvent.click(field())
    await userEvent.paste('x2')
    expect(field()).toHaveValue('K7QX-2')
  })

  it('reads a pasted link as a browser does', async () => {
    render(<Harness initial='K7Q' />)
    await userEvent.click(field())
    await userEvent.paste('/link-device?%63ode=K7QX-2M9P')
    expect(field()).toHaveValue('K7QX-2M9P')
    await userEvent.clear(field())
    // A code only after # is not the link's code
    await userEvent.paste('/link-device#help?code=K7QX-2M9P')
    expect(field()).toHaveValue('')
  })

  it('keeps the first 8 characters of a longer paste', async () => {
    render(<Harness />)
    await userEvent.click(field())
    await userEvent.paste('K7QX2M9PABCD')
    expect(field()).toHaveValue('K7QX-2M9P')
  })

  it('deletes the character before the hyphen on Backspace after it', async () => {
    render(<Harness />)
    await userEvent.type(field(), 'K7QX')
    expect(field()).toHaveValue('K7QX-')
    await userEvent.keyboard('{Backspace}')
    expect(field()).toHaveValue('K7Q')
  })

  it('deletes the character after the hyphen on Delete before it, caret kept', async () => {
    render(<Harness initial='K7QX2M9P' />)
    const input = field()
    input.focus()
    input.setSelectionRange(4, 4)
    await userEvent.keyboard('{Delete}')
    expect(input).toHaveValue('K7QX-M9P')
    expect(input.selectionStart).toBe(4)
  })

  // Phone keyboards send keydown with key "Unidentified", or no keydown
  describe('deleting on a phone keyboard', () => {
    function beforeInput(input: HTMLInputElement, inputType: string) {
      const event = new InputEvent('beforeinput', {
        inputType,
        bubbles: true,
        cancelable: true,
      })
      act(() => {
        input.dispatchEvent(event)
      })
      return event
    }

    it('reads Backspace after the hyphen from the input type', () => {
      render(<Harness initial='K7QX2M9P' />)
      const input = field()
      input.focus()
      input.setSelectionRange(5, 5)
      const event = beforeInput(input, 'deleteContentBackward')
      expect(event.defaultPrevented).toBe(true)
      expect(input).toHaveValue('K7Q2-M9P')
      expect(input.selectionStart).toBe(3)
    })

    it('reads Delete before the hyphen from the input type', () => {
      render(<Harness initial='K7QX2M9P' />)
      const input = field()
      input.focus()
      input.setSelectionRange(4, 4)
      beforeInput(input, 'deleteContentForward')
      expect(input).toHaveValue('K7QX-M9P')
      expect(input.selectionStart).toBe(4)
    })

    it.each([
      ['cut', 'deleteByCut'],
      ['deleted', 'deleteContentBackward'],
    ])('keeps the code when only the selected hyphen is %s', (_name, inputType) => {
      render(<Harness initial='K7QX2M9P' />)
      const input = field()
      input.focus()
      input.setSelectionRange(4, 5)
      const event = new InputEvent('beforeinput', { inputType, bubbles: true, cancelable: false })
      act(() => {
        input.dispatchEvent(event)
      })
      fireEvent.change(input, { target: { value: 'K7QX2M9P' } })
      expect(input).toHaveValue('K7QX-2M9P')
      expect(screen.getByTestId('chars')).toHaveTextContent('K7QX2M9P')
      expect(input.selectionStart).toBe(4)
    })

    it.each([
      ['K7QX', 'K7QX', 'K7Q'],
      ['K7QX2M9P', 'K7QX2M9P', 'K7Q2-M9P'],
    ])('treats an input that only removed the hyphen as Backspace (%s)', (initial, raw, shown) => {
      render(<Harness initial={initial} />)
      const input = field()
      input.focus()
      // The browser removed the hyphen itself: no keydown, no beforeinput
      fireEvent.change(input, { target: { value: raw } })
      expect(input).toHaveValue(shown)
    })
  })

  describe('composition', () => {
    it('leaves the value alone while the keyboard composes and formats it at the end', () => {
      render(<Harness />)
      const input = field()
      input.focus()
      fireEvent.compositionStart(input)
      fireEvent.change(input, { target: { value: 'k7qx2' } })
      expect(input).toHaveValue('k7qx2')
      // The code is known at once, so Continue can turn on
      expect(screen.getByTestId('chars')).toHaveTextContent('K7QX2')
      fireEvent.compositionEnd(input)
      expect(input).toHaveValue('K7QX-2')
      expect(screen.getByTestId('chars')).toHaveTextContent('K7QX2')
    })

    it('keeps the fourth character when a composition of four ends', () => {
      render(<Harness />)
      const input = field()
      input.focus()
      fireEvent.compositionStart(input)
      fireEvent.change(input, { target: { value: 'K7QX' } })
      fireEvent.compositionEnd(input)
      expect(input).toHaveValue('K7QX-')
    })

    it('reads a removed hyphen as Backspace during a composition too', () => {
      render(<Harness initial='K7QX2' />)
      const input = field()
      input.focus()
      fireEvent.compositionStart(input)
      fireEvent.change(input, { target: { value: 'K7QX2' } })
      fireEvent.compositionEnd(input)
      expect(input).toHaveValue('K7Q2-')
    })
  })

  it('keeps the caret in place when typing in the middle', async () => {
    render(<Harness initial='K7QX2M' />)
    const input = field()
    await userEvent.type(input, 'a', {
      initialSelectionStart: 2,
      initialSelectionEnd: 2,
    })
    expect(input).toHaveValue('K7AQ-X2M')
    expect(input.selectionStart).toBe(3)
  })

  it('moves the caret past the hyphen when the fourth character is typed in the middle', async () => {
    render(<Harness initial='K7Q2M' />)
    const input = field()
    // "K7Q|-2M": the hyphen sits after the fourth character
    expect(input).toHaveValue('K7Q2-M')
    await userEvent.type(input, 'x', {
      initialSelectionStart: 3,
      initialSelectionEnd: 3,
    })
    expect(input).toHaveValue('K7QX-2M')
    expect(input.selectionStart).toBe(5)
  })

  it('deletes across the hyphen and keeps the caret', async () => {
    render(<Harness initial='K7QX2M9P' />)
    const input = field()
    // "K7Q[X-2]M9P"
    await userEvent.type(input, '{Backspace}', {
      initialSelectionStart: 3,
      initialSelectionEnd: 6,
    })
    expect(input).toHaveValue('K7QM-9P')
    expect(input.selectionStart).toBe(3)
  })

  it('shows the example code only while there is no error', () => {
    const { rerender } = render(
      <CodeInput id='code' chars='' onChars={() => {}} />
    )
    expect(screen.getByRole('textbox')).toHaveAttribute('placeholder', 'K7QX-2M9P')
    rerender(<CodeInput id='code' chars='' onChars={() => {}} invalid />)
    expect(screen.getByRole('textbox')).not.toHaveAttribute('placeholder')
  })

  it('says when the code came from a pasted link', async () => {
    render(<Harness />)
    await userEvent.click(field())
    await userEvent.paste('https://app.textbee.dev/link-device?code=K7QX-2M9P')
    expect(screen.getByTestId('chars')).toHaveTextContent('K7QX2M9P')
    expect(screen.getByTestId('from-link')).toHaveTextContent('true')
    await userEvent.clear(field())
    await userEvent.type(field(), 'k7qx2m9p')
    expect(screen.getByTestId('from-link')).toHaveTextContent('false')
  })

  describe('with acceptLinks false', () => {
    const REFUSED = 'Type the code that the app shows. A link does not work here.'

    it('refuses a pasted link, keeps what the field held and says why', async () => {
      render(<Harness acceptLinks={false} />)
      await userEvent.type(field(), 'k7')
      await userEvent.paste('https://app.textbee.dev/link-device?code=K7QX-2M9P')
      expect(field()).toHaveValue('K7')
      expect(screen.getByTestId('chars')).toHaveTextContent('K7')
      expect(field()).toHaveAccessibleDescription(REFUSED)

      // Typing on takes the hint away
      await userEvent.type(field(), 'qx2m9p')
      expect(field()).toHaveValue('K7QX-2M9P')
      expect(screen.queryByText(REFUSED)).not.toBeInTheDocument()
      expect(screen.getByTestId('from-link')).toHaveTextContent('false')
    })

    it('does not pass a refused link to the parent while the keyboard composes', () => {
      render(<Harness acceptLinks={false} />)
      const input = field()
      input.focus()
      fireEvent.compositionStart(input)
      fireEvent.change(input, { target: { value: '/link-device?code=K7' } })
      expect(screen.getByTestId('chars')).toHaveTextContent('')
    })

    it.each([
      'app.textbee.dev/link-device?code=k7qx2m9p',
      '/link-device?code=K7QX-2M9P',
    ])('refuses the link %j in a typed value too', (text) => {
      render(<Harness acceptLinks={false} />)
      fireEvent.change(field(), { target: { value: text } })
      expect(field()).toHaveValue('')
      expect(screen.getByTestId('chars')).toHaveTextContent('')
      expect(screen.getByText(REFUSED)).toBeInTheDocument()
    })

    it('still takes a pasted code', async () => {
      render(<Harness acceptLinks={false} />)
      await userEvent.click(field())
      await userEvent.paste('K7QX-2M9P')
      expect(field()).toHaveValue('K7QX-2M9P')
    })
  })

  it('has the attributes of a one-time code field', () => {
    render(<Harness />)
    const input = field()
    expect(input).toHaveAttribute('autocomplete', 'one-time-code')
    expect(input).toHaveAttribute('autocapitalize', 'characters')
    expect(input).toHaveAttribute('autocorrect', 'off')
    expect(input).toHaveAttribute('spellcheck', 'false')
    expect(input).toHaveAttribute('inputmode', 'text')
    expect(input).toHaveAttribute('maxlength', '9')
  })
})
