import { HttpStatus } from '@nestjs/common'
import {
  MAX_MESSAGE_BYTES,
  assertMessageFits,
  messageByteLength,
} from './message-size'

describe('messageByteLength', () => {
  it.each([
    ['ASCII', 'Hello', 5],
    ['Latin with accents', 'éè', 4],
    ['Cyrillic', 'при', 6],
    ['Chinese', '中文', 6],
    ['an emoji, as the phone stores it', '\u{1F600}', 6],
    ['NUL', '\u0000', 2],
    ['empty', '', 0],
  ])('counts %s', (_name, text, bytes) => {
    expect(messageByteLength(text)).toBe(bytes)
  })

  it('matches UTF-8 for text inside the Basic Multilingual Plane', () => {
    const text = 'Order é п 中 € 123'
    expect(messageByteLength(text)).toBe(Buffer.byteLength(text, 'utf8'))
  })

  it('stops counting once it passes stopAfter', () => {
    const huge = 'x'.repeat(2_000_000)
    expect(messageByteLength(huge, MAX_MESSAGE_BYTES)).toBe(
      MAX_MESSAGE_BYTES + 1,
    )
    expect(messageByteLength('Hello', MAX_MESSAGE_BYTES)).toBe(5)
  })
})

describe('assertMessageFits', () => {
  it('accepts a message at the limit', () => {
    expect(() => assertMessageFits('a'.repeat(MAX_MESSAGE_BYTES))).not.toThrow()
  })

  it('refuses a message one byte over the limit, naming the field', () => {
    expect.assertions(2)
    try {
      assertMessageFits(
        'a'.repeat(MAX_MESSAGE_BYTES + 1),
        'messages[2].message',
      )
    } catch (e) {
      expect(e.getStatus()).toBe(HttpStatus.BAD_REQUEST)
      expect(e.getResponse()).toEqual({
        success: false,
        error:
          'messages[2].message is 9001 bytes long. The limit is 9000 bytes in UTF-8, where an emoji counts as 6 bytes. Split the text into several messages.',
      })
    }
  })

  it('leaves a missing value to the other checks', () => {
    expect(() => assertMessageFits(undefined)).not.toThrow()
  })

  it.each([
    ['an object', { text: 'hi' }],
    ['an array', ['hi']],
  ])('refuses %s, naming the field', (_name, message) => {
    expect.assertions(2)
    try {
      assertMessageFits(message, 'messages[1].message')
    } catch (e) {
      expect(e.getStatus()).toBe(HttpStatus.BAD_REQUEST)
      expect(e.getResponse()).toEqual({
        success: false,
        error: 'messages[1].message must be text.',
      })
    }
  })

  it('accepts a number or a boolean, which is sent as its text form', () => {
    expect(() => assertMessageFits(12345)).not.toThrow()
    expect(() => assertMessageFits(true)).not.toThrow()
  })
})
