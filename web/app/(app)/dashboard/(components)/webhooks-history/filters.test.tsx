import { describe, expect, it } from 'vitest'
import {
  act,
  render,
  renderHook,
  screen,
  userEvent,
  waitFor,
} from '@/test/render'
import Filters from './filters'
import { useWebhookHistoryFilters } from './use-filters'

// Radix checks pointer-events before dispatching, which jsdom does not compute.
const user = userEvent.setup({ pointerEventsCheck: 0 })

function Harness() {
  const filters = useWebhookHistoryFilters()
  const { start, end } = filters.dateQuery
  return (
    <>
      <Filters filters={filters} devices={[]} webhooks={[]} />
      <output>{`${start.split('T')[0]}..${end.split('T')[0]}`}</output>
    </>
  )
}

const dateRangeSelect = () => screen.getAllByRole('combobox').at(-1)!

// Radix hands focus back in a zero timeout after closing, let it run first
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)))

const pick = async (name: string) => {
  await user.click(dateRangeSelect())
  await user.click(screen.getByRole('option', { name }))
  await waitFor(() =>
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  )
  await settle()
}

const typeDates = async (start: string, end: string) => {
  await user.clear(screen.getByLabelText('Start Date'))
  await user.type(screen.getByLabelText('Start Date'), start)
  await user.clear(screen.getByLabelText('End Date'))
  await user.type(screen.getByLabelText('End Date'), end)
}

describe('webhook history date range', () => {
  it('keeps the custom range popover open and attached to the select', async () => {
    render(<Harness />)
    await pick('Custom')

    const start = screen.getByLabelText('Start Date')
    expect(start).toHaveFocus()
    const wrapper = start.closest<HTMLElement>(
      '[data-radix-popper-content-wrapper]'
    )
    // Radix parks a popover without an anchor at translate(0, -200%)
    await waitFor(() => expect(wrapper?.style.transform).not.toContain('-200%'))
  })

  it('returns focus to the select when the popover closes', async () => {
    render(<Harness />)
    await pick('Custom')
    await user.keyboard('{Escape}')
    await settle()

    expect(screen.queryByLabelText('Start Date')).not.toBeInTheDocument()
    expect(dateRangeSelect()).toHaveFocus()
  })

  it('reopens with the applied dates when Custom is chosen again', async () => {
    render(<Harness />)
    await pick('Custom')
    await user.type(screen.getByLabelText('Start Date'), '2026-12-01')
    await user.type(screen.getByLabelText('End Date'), '2026-12-05')
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    await settle()
    expect(dateRangeSelect()).toHaveTextContent('Custom')

    await pick('Custom')
    expect(screen.getByLabelText('Start Date')).toHaveValue('2026-12-01')
    expect(screen.getByLabelText('End Date')).toHaveValue('2026-12-05')
    await user.keyboard('{Escape}')
    await settle()

    // With the keyboard the list opens on Custom
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Custom' })).toHaveFocus()
    )
    await user.keyboard('{Enter}')
    await settle()
    expect(screen.getByLabelText('Start Date')).toHaveValue('2026-12-01')
    await user.keyboard('{Escape}')
    await settle()

    // Coming from a preset still starts empty
    await pick('Last 7 Days')
    await pick('Custom')
    expect(screen.getByLabelText('Start Date')).toHaveValue('')
  })

  it.each([
    ['Escape', () => user.keyboard('{Escape}')],
    ['a click outside', () => user.click(document.body)],
    [
      'opening the list',
      async () => {
        await user.click(dateRangeSelect())
        await user.keyboard('{Escape}')
      },
    ],
  ])('drops dates that were not applied on %s', async (_, dismiss) => {
    render(<Harness />)
    const query = screen.getByRole('status')
    await pick('Custom')
    await typeDates('2026-12-01', '2026-12-05')
    await dismiss()
    await settle()
    expect(screen.queryByLabelText('Start Date')).not.toBeInTheDocument()
    expect(query).toHaveTextContent(/^\.\.$/)

    await pick('Custom')
    await typeDates('2026-12-01', '2026-12-05')
    await user.click(screen.getByRole('button', { name: 'Apply' }))
    await settle()
    await pick('Custom')
    await typeDates('2026-11-10', '2026-11-20')
    await dismiss()
    await settle()
    expect(query).toHaveTextContent('2026-12-01..2026-12-05')
    await pick('Custom')
    expect(screen.getByLabelText('Start Date')).toHaveValue('2026-12-01')
    expect(screen.getByLabelText('End Date')).toHaveValue('2026-12-05')
  })

  it('forgets the applied dates after Cancel or a preset', async () => {
    render(<Harness />)
    const leave = [
      () => user.click(screen.getByRole('button', { name: 'Cancel' })),
      () => pick('Last 7 Days'),
    ]
    for (const leaveCustom of leave) {
      await pick('Custom')
      await typeDates('2020-12-01', '2020-12-05')
      await user.click(screen.getByRole('button', { name: 'Apply' }))
      await settle()
      await pick('Custom')
      await leaveCustom()
      await settle()
      expect(screen.getByRole('status')).not.toHaveTextContent('2020-12-01')
      expect(screen.getByRole('status')).toHaveTextContent(/\d\.\.\d/)

      await pick('Custom')
      expect(screen.getByLabelText('Start Date')).toHaveValue('')
      await user.keyboard('{Escape}')
      await settle()
      expect(screen.getByRole('status')).toHaveTextContent(/^\.\.$/)
      await pick('Last 90 Days')
    }
  })

  it.each(['handleOpenCalChange', 'cancelCustomRange'] as const)(
    'goes back to page 1 when %s drops the dates',
    (close) => {
      const { result } = renderHook(() => useWebhookHistoryFilters())
      act(() => result.current.handleDateRangeChange('custom'))
      act(() => result.current.handlePageChange(10))
      act(() => result.current.setDateQuery({ start: '2026-11-10', end: '' }))
      act(() => result.current[close](false))
      expect(result.current.page).toBe(1)
    }
  )

  it('keeps the page when the popover closes without an edit', () => {
    const { result } = renderHook(() => useWebhookHistoryFilters())
    act(() => result.current.handleDateRangeChange('custom'))
    act(() => result.current.handlePageChange(2))
    act(() => result.current.handleOpenCalChange(false))
    expect(result.current.page).toBe(2)
  })

  it('keeps the page when an edited date is set back before closing', () => {
    const applied = { start: '2026-12-01', end: '2026-12-05' }
    const { result } = renderHook(() => useWebhookHistoryFilters())
    act(() => result.current.handleDateRangeChange('custom'))
    act(() => result.current.setDateQuery(applied))
    act(() => result.current.applyCustomRange())
    act(() => result.current.handlePageChange(3))
    act(() => result.current.handleOpenCalChange(true))
    act(() => result.current.setDateQuery({ ...applied, end: '2026-12-20' }))
    act(() => result.current.setDateQuery({ ...applied }))
    act(() => result.current.handleOpenCalChange(false))
    expect(result.current.page).toBe(3)

    act(() => result.current.handleOpenCalChange(true))
    act(() => result.current.setDateQuery({ ...applied, end: '2026-12-20' }))
    act(() => result.current.handleOpenCalChange(false))
    expect(result.current.page).toBe(1)
  })

  it.each([true, false])(
    'drops the edited dates when a page is pressed, closing first: %s',
    (closing) => {
      const { result } = renderHook(() => useWebhookHistoryFilters())
      act(() => result.current.handleDateRangeChange('custom'))
      act(() => result.current.setDateQuery({ start: '2026-11-10', end: '' }))
      const { handleOpenCalChange, handlePageChange } = result.current
      act(() => {
        if (closing) handleOpenCalChange(false)
        handlePageChange(10)
      })
      expect(result.current.page).toBe(1)
      expect(result.current.openCal).toBe(false)
      expect(result.current.dateQuery.start).toBe('')
    }
  )

  it('stays closed when the list is dismissed on Custom', async () => {
    render(<Harness />)
    await user.click(dateRangeSelect())
    // Space right after typing is part of the search, it doesn't choose
    await user.keyboard('c')
    await waitFor(() =>
      expect(screen.getByRole('option', { name: 'Custom' })).toHaveFocus()
    )
    await user.keyboard(' ')
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await settle()

    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Start Date')).not.toBeInTheDocument()
  })
})
