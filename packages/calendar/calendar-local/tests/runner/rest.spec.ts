import { instantSchema } from '@omne-harness/calendar-contract'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { expect, it, vi } from 'vitest'
import {
  createCalendarSupplyRunner,
  type CalendarRunnerConfiguration,
} from '../../src/runner/index.ts'
import { application, context } from './fixture.ts'

const START = Date.parse('2026-11-18T06:00:00.000Z')
const instantAt = (epochMs: number) => instantSchema.parse(new Date(epochMs).toISOString())
type Outstanding = Readonly<{
  runs: boolean
  due: boolean
  reactions: boolean
  nextDue: ReturnType<typeof instantAt> | null
}>
const NOTHING: Outstanding = { runs: false, due: false, reactions: false, nextDue: null }

function setup(overrides: Partial<CalendarRunnerConfiguration> = {}) {
  const time = simulatedTime({ wall: START })
  const supply = application()
  const leaves = (value: Partial<Outstanding>) =>
    supply.outstanding.mockResolvedValue({ kind: 'ok', value: { ...NOTHING, ...value } })
  leaves({})
  const runner = createCalendarSupplyRunner({
    supply,
    contextSupplier: async () => context,
    seed: null,
    initializationOperationKey: 'initialize-intent',
    acknowledgementKey: 'ack-intent',
    retryMs: 1000,
    timers: time.source,
    drainTimeoutMs: 10,
    limit: 10,
    phases: { recover: true, runDue: true, deliverReactions: true },
    observer: { name: 'test-observer', observe: () => undefined },
    ...overrides,
  })
  const cycles = () => supply.outstanding.mock.calls.length
  const settled = () => new Promise<void>(resolve => setImmediate(resolve))
  const passes = async (ms: number) => {
    time.advance(ms)
    await settled()
  }
  return { time, supply, runner, leaves, cycles, passes, settled }
}

it('rests when a cycle left nothing owed and no source is planned: no later cycle comes on its own', async () => {
  const w = setup()
  expect(await w.runner.start()).toMatchObject({ kind: 'settled', next: 'rest' })
  await w.passes(30 * 24 * 3_600_000)
  expect(w.cycles()).toBe(1)
  expect(w.supply.runDue).toHaveBeenCalledOnce()
  await w.runner.stop()
})

it('comes back at the time the earliest source is due, not before it and not at any interval', async () => {
  const w = setup()
  const due = START + 26 * 3_600_000
  w.leaves({ nextDue: instantAt(due) })
  expect(await w.runner.start()).toMatchObject({ next: { at: instantAt(due) } })
  await w.passes(26 * 3_600_000 - 1)
  expect(w.cycles()).toBe(1)
  w.leaves({ nextDue: instantAt(due + 7 * 24 * 3_600_000) })
  await w.passes(1)
  expect(w.cycles()).toBe(2)
  await w.passes(7 * 24 * 3_600_000 - 1)
  expect(w.cycles()).toBe(2)
  await w.passes(1)
  expect(w.cycles()).toBe(3)
  await w.runner.stop()
})

it.each([
  ['a prepared run', { runs: true }],
  ['a source due now', { due: true, nextDue: instantAt(START - 1) }],
  ['a reaction to hand off', { reactions: true }],
] as const)(
  'does a cycle again after the retry wait while %s is still owed',
  async (_what, owed) => {
    const w = setup()
    w.leaves(owed)
    expect(await w.runner.start()).toMatchObject({ next: 'retry' })
    await w.passes(999)
    expect(w.cycles()).toBe(1)
    w.leaves({})
    await w.passes(1)
    expect(w.cycles()).toBe(2)
    await w.passes(3_600_000)
    expect(w.cycles()).toBe(2)
    await w.runner.stop()
  },
)

it('does not wait for work of a phase it does not run', async () => {
  const w = setup({ phases: { recover: false, runDue: false, deliverReactions: false } })
  w.leaves({ runs: true, due: true, reactions: true, nextDue: instantAt(START + 1000) })
  expect(await w.runner.start()).toMatchObject({ next: 'rest' })
  await w.passes(3_600_000)
  expect(w.cycles()).toBe(1)
  await w.runner.stop()
})

it('retries when it cannot tell what is left, and when a phase failed it does not ask', async () => {
  const w = setup()
  w.supply.outstanding
    .mockResolvedValueOnce({
      kind: 'error',
      error: {
        code: 'provider_failure',
        message: 'Outstanding journal unavailable',
        retryable: true,
        requestId: context.requestId,
        details: {},
      },
    })
    .mockRejectedValueOnce(new Error('storage away'))
  expect(await w.runner.start()).toMatchObject({ next: 'retry' })
  await w.passes(1000)
  expect(w.cycles()).toBe(2)
  w.supply.runDue.mockRejectedValueOnce(new Error('network unavailable'))
  await w.passes(1000)
  expect(w.cycles()).toBe(2)
  expect(w.supply.runDue).toHaveBeenCalledTimes(3)
  await w.passes(1000)
  expect(w.cycles()).toBe(3)
  await w.passes(3_600_000)
  expect(w.cycles()).toBe(3)
  await w.runner.stop()
})

it('says a throw of the read of what is left as a failure of the cycle', async () => {
  const w = setup()
  w.supply.outstanding.mockRejectedValueOnce(new Error('storage away'))
  const cycle = await w.runner.start()
  expect(cycle.events.at(-1)).toEqual({
    kind: 'failure',
    phase: 'outstanding',
    message: 'Error: storage away',
  })
  expect(cycle.next).toBe('retry')
  await w.runner.stop()
})

it('is woken from rest by a tick, and a tick that lands in a cycle has one more cycle done after it', async () => {
  const w = setup()
  await w.runner.start()
  expect(await w.runner.tick()).toMatchObject({ kind: 'settled', next: 'rest' })
  expect(w.cycles()).toBe(2)
  const due = Promise.withResolvers<Awaited<ReturnType<typeof w.supply.runDue>>>()
  w.supply.runDue.mockReturnValueOnce(due.promise)
  const running = w.runner.tick()
  await w.settled()
  expect(w.runner.tick()).toBe(running)
  expect(w.runner.tick()).toBe(running)
  due.resolve({ kind: 'ok', value: [] })
  await running
  await w.settled()
  expect(w.cycles()).toBe(4)
  await w.passes(3_600_000)
  expect(w.cycles()).toBe(4)
  await w.runner.stop()
})

it('drops the wait for a due time when a tick comes first, and takes the wait its own cycle leaves', async () => {
  const w = setup()
  w.leaves({ nextDue: instantAt(START + 3_600_000) })
  await w.runner.start()
  w.leaves({})
  await w.runner.tick()
  await w.passes(2 * 3_600_000)
  expect(w.cycles()).toBe(2)
  await w.runner.stop()
})

it('holds no wait after it stopped', async () => {
  vi.useFakeTimers()
  try {
    const w = setup({
      timers: {
        after: (ms, fire) => {
          const timer = setTimeout(fire, ms)
          return () => clearTimeout(timer)
        },
        at: (epochMs, fire) => {
          const timer = setTimeout(fire, Math.max(0, epochMs - Date.now()))
          return () => clearTimeout(timer)
        },
      },
    })
    w.leaves({ nextDue: instantAt(Date.now() + 3_600_000) })
    await w.runner.start()
    expect(vi.getTimerCount()).toBe(1)
    await w.runner.stop()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
