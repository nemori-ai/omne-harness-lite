import { describe, expect, it } from 'vitest'
import { afterRun, NOT_RUN, ticked } from '../src/tick-backoff.ts'

const idle = (progressed: boolean) => ({ kind: 'idle', progressed }) as const

describe('the tick backoff of a call the executor holds', () => {
  it('waits twice as many ticks after each run without progress, up to a minute', () => {
    let quiet = NOT_RUN
    const waits: number[] = []
    for (let run = 0; run < 8; run += 1) {
      quiet = afterRun(1000, idle(false), quiet)
      waits.push(quiet.ticksLeft)
    }
    expect(waits).toEqual([2, 4, 8, 16, 32, 60, 60, 60])
  })

  it('starts from one tick again after a run with progress, idle or yielded, and only then', () => {
    const behind = afterRun(1000, idle(false), afterRun(1000, idle(false), NOT_RUN))
    expect(afterRun(1000, idle(true), behind)).toEqual({ runs: 0, ticksLeft: 1 })
    expect(afterRun(1000, { kind: 'yielded', progressed: true }, behind)).toEqual({
      runs: 0,
      ticksLeft: 1,
    })
    expect(afterRun(1000, { kind: 'yielded', progressed: false }, behind).runs).toBe(3)
    expect(afterRun(1000, { kind: 'blocked', diagnostic: 'held' }, behind).runs).toBe(3)
    expect(afterRun(1000, { kind: 'waiting', key: 'queue' }, behind).runs).toBe(3)
  })

  it('counts in ticks of the retry delay: at 50 ms a minute is 1200 ticks', () => {
    let quiet = NOT_RUN
    for (let run = 0; run < 20; run += 1) quiet = afterRun(50, idle(false), quiet)
    expect(quiet.ticksLeft).toBe(1200)
  })

  it('is due on the tick that uses up its wait, not before, and at once before its first run', () => {
    const first = ticked({ runs: 1, ticksLeft: 2 })
    expect(first).toEqual({ due: false, quiet: { runs: 1, ticksLeft: 1 } })
    expect(ticked(first.quiet)).toEqual({ due: true, quiet: { runs: 1, ticksLeft: 0 } })
    expect(ticked(NOT_RUN).due).toBe(true)
  })
})
