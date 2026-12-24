import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-drb')

it('exports the constructor of the schedule kind and its key', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['SCHEDULE_KIND', 'createScheduleKind'])
})
