import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-ui')

it('the public entry exports the schedule page only', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['SchedulePage'])
})
