import { describe, expect, it } from 'vitest'
import { createPushAgain } from '../src/plugins/push-again.ts'

type Target = Readonly<{ call: string }>
const ONE: Target = { call: 'one' }
const SETTLED = { acknowledgement: 'acknowledged', cleanup: 'released', result: null, accounts: [] }
const CLEANING = { ...SETTLED, cleanup: 'pending' }

/** The pauses asked for, each ended by hand, over a clock that moves only when told. */
function owing() {
  const pauses: { ms: number; end(elapsed: boolean): void }[] = []
  const woken: Target[] = []
  let now = 0
  const clock = { now: () => new Date(now).toISOString() }
  const again = createPushAgain<Target>({
    keyOf: target => target.call,
    paused: ms => new Promise(resolve => pauses.push({ ms, end: resolve })),
    wake: target => woken.push(target),
    clock,
    delaysMs: [5, 50],
  })
  return { again, pauses, woken, advance: (ms: number) => (now += ms) }
}

describe('the next wake of a call that still owes work', () => {
  it('waits no sooner than the call is owed, and the delay table when that is longer', () => {
    const o = owing()
    o.again.owe(ONE, 60_000)
    o.again.settle('one', ONE, SETTLED)
    expect(o.pauses.map(pause => pause.ms)).toEqual([60_000])
    const short = owing()
    short.again.owe(ONE, 1)
    short.again.settle('one', ONE, SETTLED)
    expect(short.pauses.map(pause => pause.ms)).toEqual([5])
  })

  it('takes the soonest of the marks of one wake, and the table while other work is left', () => {
    const o = owing()
    o.again.owe(ONE, 60_000)
    o.again.mark(ONE)
    o.again.settle('one', ONE, SETTLED)
    expect(o.pauses.map(pause => pause.ms)).toEqual([5])
    const left = owing()
    left.again.owe(ONE, 60_000)
    left.again.settle('one', ONE, CLEANING)
    expect(left.pauses.map(pause => pause.ms)).toEqual([5])
  })

  it('starts a sooner pause beside a long one that runs, and no later one', async () => {
    const o = owing()
    o.again.owe(ONE, 60_000)
    o.again.settle('one', ONE, SETTLED)
    o.advance(10)
    o.again.owe(ONE, 600_000)
    o.again.settle('one', ONE, SETTLED)
    expect(o.pauses.map(pause => pause.ms)).toEqual([60_000])
    o.again.settle('one', o.again.mark(ONE), SETTLED)
    expect(o.pauses.map(pause => pause.ms)).toEqual([60_000, 50])
    expect(o.again.waits('one')).toBe(true)
    o.pauses[1]?.end(true)
    await Promise.resolve()
    expect(o.woken).toEqual([ONE])
  })

  it('owes nothing after a wake that marked nothing and left nothing', () => {
    const o = owing()
    o.again.owe(ONE, null)
    o.again.settle('one', ONE, SETTLED)
    expect(o.pauses).toEqual([])
    expect(o.again.waits('one')).toBe(false)
  })
})
