import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/calendar-protocol')

it('exports the calendar/v1 protocol contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['calendarProtocol'])
})
