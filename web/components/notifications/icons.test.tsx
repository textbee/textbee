import { expect, it } from 'vitest'
import { render } from '@/test/render'
import { noticeIcon } from './icons'

// Every name the admin can choose. The API has the same list.
const NAMES = `
  alert-circle
  alert-triangle
  arrow-up-right
  bell
  bell-ring
  book-open
  calendar
  check-circle
  clock
  credit-card
  download
  external-link
  file-text
  gift
  heart
  help-circle
  info
  key
  lightbulb
  link
  lock
  mail
  megaphone
  message-circle
  message-square
  party-popper
  phone
  refresh-cw
  rocket
  send
  settings
  shield
  shield-alert
  shield-check
  smartphone
  sparkles
  star
  trending-up
  users
  wallet
  wifi-off
  zap
`
  .trim()
  .split(/\s+/)

it('draws a different icon for each name', () => {
  const drawings = NAMES.map((name) => {
    const Icon = noticeIcon(name)
    if (!Icon) throw new Error(`No icon for ${name}`)
    return render(<Icon />).container.querySelector('svg')!.innerHTML
  })
  expect(new Set(drawings).size).toBe(42)
})

it('shows none for a name it does not know', () => {
  expect(noticeIcon('confetti')).toBeUndefined()
  expect(noticeIcon(undefined)).toBeUndefined()
})
