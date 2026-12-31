import { describe, expect, it } from 'vitest'
import { unreadableRow } from '@omne-harness/model-contract/provider'
import { createPushAgain } from '../src/plugins/push-again.ts'

type Target = Readonly<{ call: string }>
const ONE: Target = { call: 'one' }
const SETTLED = { acknowledgement: 'acknowledged', cleanup: 'released', result: null, accounts: [] }
const CLEANING = { ...SETTLED, cleanup: 'pending' }
const UNREAD = { ...CLEANING, acknowledgement: 'none' }
const DENIED = { kind: 'denied', action: 'content' } as const
const DOWN = { kind: 'unavailable', dependency: 'records', diagnostic: 'synthetic' } as const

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

  it('owes nothing for a call whose stored rows do not read, whatever else is owed or left', () => {
    const o = owing()
    o.again.owe(ONE, 60_000)
    o.again.mark(ONE, unreadableRow('md_call.state: json'))
    o.again.mark(ONE)
    o.again.settle('one', ONE, CLEANING)
    expect(o.pauses).toEqual([])
    o.again.settle('one', ONE, CLEANING)
    expect(o.pauses.map(pause => pause.ms)).toEqual([5])
  })

  it('owes nothing after a wake that marked nothing and left nothing', () => {
    const o = owing()
    o.again.owe(ONE, null)
    o.again.settle('one', ONE, SETTLED)
    expect(o.pauses).toEqual([])
    expect(o.again.waits('one')).toBe(false)
  })

  it.each([
    ['no record', undefined],
    ['a record without its result', UNREAD],
  ])('owes a call with %s although nothing marked it', (_, record) => {
    const o = owing()
    o.again.settle('one', ONE, record)
    expect(o.pauses.map(pause => pause.ms)).toEqual([5])
  })

  it.each([
    ['has not settled', (o: ReturnType<typeof owing>) => o.again.excuse(ONE)],
    ['failed for good', (o: ReturnType<typeof owing>) => o.again.mark(ONE, DENIED)],
  ])('excuses a call without its result that %s, for that one wake only', (_, excuse) => {
    const o = owing()
    excuse(o)
    o.again.settle('one', ONE, UNREAD)
    expect(o.pauses).toEqual([])
    o.again.settle('one', ONE, UNREAD)
    expect(o.pauses.map(pause => pause.ms)).toEqual([5])
  })

  it('wakes an excused call that another part of the wake marked', () => {
    const o = owing()
    o.again.excuse(ONE)
    o.again.mark(ONE, DOWN)
    o.again.settle('one', ONE, UNREAD)
    expect(o.pauses.map(pause => pause.ms)).toEqual([5])
  })

  it('excuses no work that a record still shows', () => {
    const o = owing()
    o.again.excuse(ONE)
    o.again.settle('one', ONE, CLEANING)
    expect(o.pauses.map(pause => pause.ms)).toEqual([5])
  })
})
