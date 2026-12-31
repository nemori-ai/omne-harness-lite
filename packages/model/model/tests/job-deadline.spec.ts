import { describe, expect, it } from 'vitest'
import {
  deadlinePassed,
  followIntervals,
  jobOverdue,
  nextLook,
  upstreamDue,
} from '../src/job-deadline.ts'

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

it('judges a request stored before the deadline moved to the send by the instant it was stored with', async () => {
  const stored = { kind: 'generation', deadline: '2026-12-03T10:15:00.000Z' } as never
  const demand = { dispatch: 'mdisp_old' } as never
  const at = (now: string) => ({
    commands: { dispatches: async () => ({ ok: [] }) } as never,
    clock: { now: () => now },
  })
  expect(await jobOverdue(at('2026-12-03T10:14:59.000Z'), { demand }, stored)).toBe(false)
  expect(await jobOverdue(at('2026-12-03T10:15:01.000Z'), { demand }, stored)).toBe(true)
})

describe('when a job is looked at next', () => {
  const now = '2026-12-22T10:00:00.000Z'
  const every = {
    jobFollowIntervalMs: 1000,
    batchFollowIntervalMs: 15_000,
    unkeptDelaysMs: [2000, 7000],
  }
  const batch = { batch: true } as const
  it('waits the interval of its kind, and no longer than just past its deadline', () => {
    expect(nextLook(now, every, { demand: {} })).toBe('2026-12-22T10:00:01.000Z')
    expect(nextLook(now, every, { demand: batch })).toBe('2026-12-22T10:00:15.000Z')
    const soon = { demand: batch, due: '2026-12-22T10:00:04.000Z' }
    expect(nextLook(now, every, soon)).toBe('2026-12-22T10:00:04.001Z')
    const later = { demand: batch, due: '2026-12-22T10:01:00.000Z' }
    expect(nextLook(now, every, later)).toBe('2026-12-22T10:00:15.000Z')
    const past = { demand: batch, due: '2026-12-22T09:00:00.000Z' }
    expect(nextLook(now, every, past)).toBe('2026-12-22T10:00:15.000Z')
  })

  it('waits longer each time media keeps its products out, holds the last, and starts over after any other answer', () => {
    const entry = { demand: {}, due: '2026-12-22T10:00:07.000Z' }
    const look = (kind: 'unkept' | 'running') => nextLook(now, every, entry, { kind })
    expect(look('unkept')).toBe('2026-12-22T10:00:02.000Z')
    for (let more = 0; more < 3; more += 1) expect(look('unkept')).toBe('2026-12-22T10:00:07.000Z')
    expect(look('running')).toBe('2026-12-22T10:00:01.000Z')
    expect(look('unkept')).toBe('2026-12-22T10:00:02.000Z')
    const soon = { demand: {}, due: '2026-12-22T10:00:01.000Z' }
    expect(nextLook(now, every, soon, { kind: 'unkept' })).toBe('2026-12-22T10:00:01.001Z')
  })
})

it('looks at a generation each second and at a batch each quarter of a minute, unless told otherwise', () => {
  const own = {
    jobFollowIntervalMs: 1000,
    batchFollowIntervalMs: 15_000,
    unkeptDelaysMs: [1000, 5000, 30_000],
  }
  expect(followIntervals({})).toEqual(own)
  expect(followIntervals({ batchFollowIntervalMs: 1, unkeptDelaysMs: [3] })).toEqual({
    ...own,
    batchFollowIntervalMs: 1,
    unkeptDelaysMs: [3],
  })
})
