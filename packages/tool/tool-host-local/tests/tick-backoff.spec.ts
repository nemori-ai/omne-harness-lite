import { describe, expect, it } from 'vitest'
import { afterRun, NOT_RUN, nothingOwed, stillOwed, ticked } from '../src/tick-backoff.ts'

const IDLE = { kind: 'idle' } as const
const FAILED = {
  kind: 'failed',
  failure: { kind: 'invalid', field: 'call', reason: 'test' },
} as const

describe('the tick of a call the executor holds', () => {
  it('leaves a call that waits for its own wake-up alone for a minute: the tick only backs up a lost one', () => {
    expect(afterRun(50, IDLE, NOT_RUN).ticksLeft).toBe(1200)
    expect(afterRun(1000, { kind: 'waiting', key: 'queue' }, NOT_RUN).ticksLeft).toBe(60)
    expect(afterRun(1000, { kind: 'yielded', progressed: true }, NOT_RUN).ticksLeft).toBe(60)
  })

  it('runs a failed call again after twice as many ticks each time, up to a minute, and from the start after a run that did not fail', () => {
    let quiet = NOT_RUN
    const waits: number[] = []
    for (let run = 0; run < 8; run += 1) {
      quiet = afterRun(1000, FAILED, quiet)
      waits.push(quiet.ticksLeft)
    }
    expect(waits).toEqual([2, 4, 8, 16, 32, 60, 60, 60])
    expect(afterRun(1000, FAILED, afterRun(1000, IDLE, quiet)).ticksLeft).toBe(2)
  })

  it('drives a delivery that is still owed again after twice as many ticks each time, whatever the runs in between', () => {
    let quiet = NOT_RUN
    const waits: number[] = []
    for (let run = 0; run < 8; run += 1) {
      quiet = stillOwed(1000, afterRun(1000, IDLE, quiet))
      waits.push(quiet.ticksLeft)
    }
    expect(waits).toEqual([2, 4, 8, 16, 32, 60, 60, 60])
    expect(stillOwed(1000, nothingOwed(quiet)).ticksLeft).toBe(2)
  })

  it('is due on the tick that uses up its wait, not before, and at once before its first run', () => {
    const first = ticked({ ...NOT_RUN, ticksLeft: 2 })
    expect(first).toEqual({ due: false, quiet: { ...NOT_RUN, ticksLeft: 1 } })
    expect(ticked(first.quiet)).toEqual({ due: true, quiet: { ...NOT_RUN, ticksLeft: 0 } })
    expect(ticked(NOT_RUN).due).toBe(true)
  })
})
