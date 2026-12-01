import { ScheduleCandidateSchema, type ScheduleInstant } from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import { candidateDueAt, missedBefore, staggerOffsetMs, withDueAt } from '../../src/index.ts'
import { observation, definition } from '../management/fixtures.ts'

const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const of = (n: number, windowMs = 3_600_000, policyVersion = 'p1') =>
  staggerOffsetMs({ feature: 'tea.daily', scheduleId: uuid(n), policyVersion, windowMs })

describe('stagger offset', () => {
  it('answers the same offset for the same input, inside [0, window), different across 500 subscriptions', () => {
    const offsets = Array.from({ length: 500 }, (_, n) => of(n))
    const distinct = new Set(offsets).size
    console.info(`stagger: 500 inputs, ${distinct} distinct offsets`)
    expect({
      again: Array.from({ length: 500 }, (_, n) => of(n)),
      outside: offsets.filter(
        offset => !Number.isInteger(offset) || offset < 0 || offset >= 3_600_000,
      ),
      allSame: distinct === 1,
    }).toEqual({ again: offsets, outside: [], allSame: false })
  })
  it('depends on the feature, the subscription and the policy version; a window of zero answers zero', () => {
    const base = of(1)
    const other = staggerOffsetMs({
      feature: 'tea.weekly',
      scheduleId: uuid(1),
      policyVersion: 'p1',
      windowMs: 3_600_000,
    })
    expect({
      policy: of(1, 3_600_000, 'p2') !== base,
      feature: other !== base,
      none: of(1, 0),
    }).toEqual({
      policy: true,
      feature: true,
      none: 0,
    })
  })
  it('is SHA-256, first 8 bytes big-endian, modulo the window', () => {
    expect(of(1, 1000)).toEqual(of(1, 1_000_000_000) % 1000)
  })
})

describe('due time', () => {
  it('is the scheduled time plus the offset, and the scheduled time with no offset', () => {
    const next = ScheduleCandidateSchema.parse(observation(definition, 1).next)
    expect([candidateDueAt(next, 1500), candidateDueAt(next, 0)]).toEqual([
      '2026-11-05T09:00:01.500Z',
      next.scheduledAt,
    ])
  })
  it('a subscription with an offset gives a candidate its due time; none, or an offset of zero, leaves it as it is', () => {
    const next = ScheduleCandidateSchema.parse(observation(definition, 1).next)
    const kept = { feature: 'f', featureVersion: 1, parameters: {}, policyVersion: 'p1' }
    expect([
      withDueAt(next, { ...kept, staggerOffsetMs: 1500 }).dueAt,
      withDueAt(next, { ...kept, staggerOffsetMs: 0 }),
      withDueAt(next, null),
    ]).toEqual(['2026-11-05T09:00:01.500Z', next, next])
  })
  it('the original times missed until a watch start are those due before it: the start less the offset', () => {
    const next = ScheduleCandidateSchema.parse(observation(definition, 1).next)
    const late = { ...next, dueAt: candidateDueAt(next, 1500) }
    const start = '2026-11-05T09:00:10.000Z' as ScheduleInstant
    expect([missedBefore(start, late), missedBefore(start, next)]).toEqual([
      '2026-11-05T09:00:08.500Z',
      '2026-11-05T09:00:10.000Z',
    ])
  })
})
