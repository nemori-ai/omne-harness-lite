import { expect, it } from 'vitest'
import { deadlinePassed } from '../src/job-deadline.ts'

it('passes only after the deadline, and never when a moment cannot be read', () => {
  expect(deadlinePassed('2026-12-03T10:00:00Z', '2026-12-03T11:00:00Z')).toBe(false)
  expect(deadlinePassed('2026-12-03T11:00:00Z', '2026-12-03T11:00:00Z')).toBe(false)
  expect(deadlinePassed('2026-12-03T11:00:01Z', '2026-12-03T11:00:00Z')).toBe(true)
  expect(deadlinePassed('not-a-moment', '2026-12-03T11:00:00Z')).toBe(false)
  expect(deadlinePassed('2026-12-03T11:00:01Z', 'not-a-moment')).toBe(false)
})
