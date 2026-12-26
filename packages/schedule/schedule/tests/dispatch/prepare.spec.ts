import { describe, expect, it } from 'vitest'
import type { ScheduleCandidate, ScheduleInstant } from '@omne-harness/schedule-contract'
import { admitCommand, refreshCommand, type DispatcherPorts } from '../../src/dispatch/prepare.ts'
import type { DispatchSchedule, DispatchState } from '../../src/dispatch/types.ts'

const T0 = Date.parse('2026-11-04T00:00:00.000Z')
const MINUTE = 60_000
const at = (minutes: number) => new Date(T0 + minutes * MINUTE).toISOString() as ScheduleInstant
const slot = (minutes: number) => ({ scheduledAt: at(minutes), sourceKeys: [] }) as never
const CONSUMED = 5

function item(state: Partial<DispatchState>, eligibleLimit: number | null = null) {
  return {
    record: {
      activationExclusive: at(-10),
      quota: { kind: 'held', reservationRef: 'r' },
      view: {
        scheduleId: 's',
        revision: 1,
        control: 'active',
        standing: { kind: 'ready', reasons: [] },
        eligibleConsumed: CONSUMED,
        acceptedJobCount: 0,
        definition: {
          recurrence: { kind: 'cron' },
          limits: { eligibleLimit, jobLimit: null, excludeDates: [] },
          purpose: { kind: 'execution', catchUp: { kind: 'none' }, overlap: 'parallel' },
        },
      },
    },
    state: {
      revision: 1,
      watchedFrom: at(-10),
      watchedCause: 'enabled',
      disposedThrough: null,
      next: null,
      block: null,
      selected: [],
      counting: null,
      ...state,
    },
    latest: null,
    unfinishedJobs: 0,
  } as unknown as DispatchSchedule
}

/** A rule with a slot every minute, and every question the dispatcher asked of the prediction. */
function world() {
  const asked: { after: string; count: number; counted: number }[] = []
  const ports = {
    owner: { kind: 'tenant', tenantId: 't', ownerId: 'o' },
    policy: {
      intervalMs: 1000,
      gapMs: 1000,
      roundLimit: 10,
      classifyPages: 5,
      busyWaitMs: 1_800_000,
    },
    standing: async () => ({ kind: 'eligible' }),
    missingCarriers: () => [],
    async predict(_record: unknown, after: ScheduleInstant, count: number, counted: number) {
      asked.push({ after, count, counted })
      const first = Math.floor((Date.parse(after) - T0) / MINUTE) + 1
      const candidates = Array.from({ length: count }, (_, index) => slot(first + index))
      return { kind: 'ok', candidates: candidates as ScheduleCandidate[], complete: true }
    },
  } as unknown as DispatcherPorts
  return { ports, asked }
}

describe('what the dispatcher tells the prediction about where the count stands', () => {
  it('a refresh counts the consumed slots and the ones queued to be caught up', async () => {
    const w = world()
    const queued = item({ disposedThrough: at(9), selected: [slot(8), slot(9)] })
    await refreshCommand(w.ports, queued, at(10))
    expect(w.asked).toEqual([{ after: at(9), count: 1, counted: CONSUMED + 2 }])
  })

  it('the first refresh of a schedule, with no dispatch state yet, counts on from what it consumed', async () => {
    const w = world()
    await refreshCommand(w.ports, { ...item({}), state: null }, at(10))
    expect(w.asked).toEqual([{ after: at(10), count: 1, counted: CONSUMED }])
  })

  it('a due slot counts itself before asking what follows it', async () => {
    const w = world()
    await admitCommand(w.ports, item({ next: slot(3) }), null, at(3))
    expect(w.asked).toEqual([{ after: at(3), count: 1, counted: CONSUMED + 1 }])
  })

  it('a missed stretch counts on page by page, then counts the whole stretch before asking what follows it', async () => {
    const w = world()
    const watch = { beatAt: at(150), watchFrom: at(150) }
    const command = await admitCommand(w.ports, item({ next: slot(0) }), watch, at(150))
    expect(w.asked.map(question => [question.count, question.counted])).toEqual([
      [100, CONSUMED],
      [100, CONSUMED + 100],
      [1, CONSUMED + 150],
    ])
    expect(command).toMatchObject({ kind: 'classify', next: { scheduledAt: at(150) } })
    expect(command?.kind === 'classify' ? command.counted?.length : null).toBe(150)
  })
})

it('a due slot is neither taken nor blocked while it is not known whether a carrier is missing; one that is missing blocks it by name', async () => {
  const due = (missing: readonly string[] | null) =>
    admitCommand(
      { ...world().ports, missingCarriers: () => missing },
      item({ next: slot(3) }),
      null,
      at(3),
    )
  expect(await due(null)).toBeNull()
  expect(await due(['aims'])).toMatchObject({
    decision: { kind: 'block', reasons: ['carrier-missing:aims'] },
  })
  expect(await due([])).toMatchObject({ kind: 'admit', decision: { kind: 'accept' } })
})

describe('a staggered slot is missed by its due time, not by its original time', () => {
  const SECOND = 1000
  const staggered = (minutes: number) =>
    ({
      scheduledAt: at(minutes),
      dueAt: new Date(T0 + minutes * MINUTE + 30 * SECOND).toISOString(),
      sourceKeys: [],
    }) as never
  const since = (ms: number) => new Date(T0 + 3 * MINUTE + ms).toISOString() as ScheduleInstant

  it('the host came back after its original time but before its due time: it is admitted when due', async () => {
    const w = world()
    const watch = { beatAt: since(10 * SECOND), watchFrom: since(10 * SECOND) }
    const command = await admitCommand(
      w.ports,
      item({ next: staggered(3) }),
      watch,
      since(30 * SECOND),
    )
    expect(command).toMatchObject({ kind: 'admit', slot: { scheduledAt: at(3) } })
  })

  it('the host came back exactly at its due time: it is admitted', async () => {
    const w = world()
    const watch = { beatAt: since(30 * SECOND), watchFrom: since(30 * SECOND) }
    const command = await admitCommand(
      w.ports,
      item({ next: staggered(3) }),
      watch,
      since(30 * SECOND),
    )
    expect(command).toMatchObject({ kind: 'admit' })
  })

  it('a stretch counts the original times due before the watch start; the one due after it comes next', async () => {
    const w = world()
    const watch = { beatAt: since(10 * SECOND), watchFrom: since(10 * SECOND) }
    const command = await admitCommand(
      w.ports,
      item({ next: staggered(0) }),
      watch,
      since(10 * SECOND),
    )
    expect(command).toMatchObject({ kind: 'classify', next: { scheduledAt: at(3) } })
    expect(
      command?.kind === 'classify' ? command.counted?.map(slot => slot.scheduledAt) : null,
    ).toEqual([at(0), at(1), at(2)])
  })

  it('the host came back after its due time: it is missed', async () => {
    const w = world()
    const watch = { beatAt: since(31 * SECOND), watchFrom: since(31 * SECOND) }
    const command = await admitCommand(
      w.ports,
      item({ next: staggered(3) }),
      watch,
      since(31 * SECOND),
    )
    expect(command).toMatchObject({ kind: 'classify', reason: 'catch-up-none' })
  })
})
