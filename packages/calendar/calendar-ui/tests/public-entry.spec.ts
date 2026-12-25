import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/calendar-ui')

it('the public entry exports the calendar page only', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['CalendarPage'])
})
