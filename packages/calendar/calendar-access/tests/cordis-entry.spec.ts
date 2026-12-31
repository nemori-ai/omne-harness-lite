import { expect, it } from 'vitest'

const cordisEntry = await import('@omne-harness/calendar-access/cordis')

it('exports the access plugin factory', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createCalendarAccessPlugin'])
})
