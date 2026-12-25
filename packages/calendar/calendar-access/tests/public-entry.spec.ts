import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/calendar-access')

it('exports the contribution of calendar/v1', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createCalendarContribution'])
})
