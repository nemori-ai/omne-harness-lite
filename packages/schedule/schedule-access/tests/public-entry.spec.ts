import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-access')

it('exports the contribution of schedule/v3', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['createScheduleContribution'])
})
