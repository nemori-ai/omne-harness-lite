import { expect, it } from 'vitest'

it('exports the constructor of the schedule kind and its key', async () => {
  const root = (await import('@omne-harness/schedule-drb')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['SCHEDULE_KIND', 'createScheduleKind'])
})
