import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/schedule-protocol')

it('exports the schedule/v3 protocol contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['scheduleProtocol'])
})
