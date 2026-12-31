import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/schedule-local/cordis')

it('exports the local plugin factory only', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(['createScheduleLocalPlugin'])
})
