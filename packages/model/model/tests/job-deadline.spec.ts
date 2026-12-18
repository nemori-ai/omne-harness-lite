import { expect, it } from 'vitest'
import { deadlinePassed, upstreamDue } from '../src/job-deadline.ts'

it('passes only after the deadline, and never when a moment cannot be read', () => {
  expect(deadlinePassed('2026-12-03T10:00:00Z', '2026-12-03T11:00:00Z')).toBe(false)
  expect(deadlinePassed('2026-12-03T11:00:00Z', '2026-12-03T11:00:00Z')).toBe(false)
  expect(deadlinePassed('2026-12-03T11:00:01Z', '2026-12-03T11:00:00Z')).toBe(true)
  expect(deadlinePassed('not-a-moment', '2026-12-03T11:00:00Z')).toBe(false)
  expect(deadlinePassed('2026-12-03T11:00:01Z', 'not-a-moment')).toBe(false)
})

it('counts the span of the upstream from the send, from a later moment when the send was not kept, and not at all with neither', () => {
  expect(upstreamDue('600000', '2026-12-03T10:00:00.000Z', '2026-12-03T10:30:00.000Z')).toBe(
    '2026-12-03T10:10:00.000Z',
  )
  expect(upstreamDue('600000', null, '2026-12-03T10:30:00.000Z')).toBe('2026-12-03T10:40:00.000Z')
  expect(upstreamDue('600000', null, 'not-a-moment')).toBeNull()
})
