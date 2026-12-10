import { describe, expect, it } from 'vitest'
import { createWarmFirst, createWarmFirstGate, type WarmFirst } from '../src/send/warm-first.ts'

const LIMIT = 5_000
const KEY = 'receiver two-layers'

describe('the gate that lets one first request go before the others that share its beginning', () => {
  it('lets the first to arrive go, and holds those that arrive while it has no response', () => {
    const gate = createWarmFirst(LIMIT)
    expect(gate.arrive(KEY, 'a', 0)).toBe('go')
    expect(gate.arrive(KEY, 'b', 10)).toBe('hold')
    expect(gate.arrive(KEY, 'c', 20)).toBe('hold')
    // Another beginning, or another receiver, is another gate.
    expect(gate.arrive('receiver other-layers', 'd', 30)).toBe('go')
  })

  it('lets all that are held go when the response of one that went has started, and holds nobody after', () => {
    const gate = createWarmFirst(LIMIT)
    gate.arrive(KEY, 'a', 0)
    gate.arrive(KEY, 'b', 10)
    gate.arrive(KEY, 'c', 20)
    expect(gate.started(KEY, 'a', 900, null)).toEqual(['b', 'c'])
    expect(gate.started(KEY, 'b', 950, null)).toEqual([])
    // With no lifetime told the gate remembers nothing: the next to arrive goes first again.
    expect(gate.arrive(KEY, 'd', 1_000)).toBe('go')
    expect(gate.arrive(KEY, 'e', 1_001)).toBe('hold')
  })

  it('holds nobody while the entry the first one wrote is believed to live, and again once it ran out', () => {
    const gate = createWarmFirst(LIMIT)
    gate.arrive(KEY, 'a', 0)
    gate.started(KEY, 'a', 900, 300_000)
    expect(gate.arrive(KEY, 'b', 1_000)).toBe('go')
    expect(gate.arrive(KEY, 'c', 1_001)).toBe('go')
    expect(gate.arrive(KEY, 'd', 300_900)).toBe('go')
    expect(gate.arrive(KEY, 'e', 300_901)).toBe('hold')
  })

  it('puts the one held longest in the place of a first one that ended with no response, and nobody when none is held', () => {
    const gate = createWarmFirst(LIMIT)
    gate.arrive(KEY, 'a', 0)
    gate.arrive(KEY, 'b', 10)
    gate.arrive(KEY, 'c', 20)
    expect(gate.ended(KEY, 'a')).toBe('b')
    // b is the first one now: c stays held until b is answered.
    expect(gate.arrive(KEY, 'd', 30)).toBe('hold')
    expect(gate.started(KEY, 'b', 40, null)).toEqual(['c', 'd'])
    gate.arrive(KEY, 'e', 50)
    expect(gate.ended(KEY, 'e')).toBeNull()
    expect(gate.arrive(KEY, 'f', 60)).toBe('go')
  })

  it('does nothing when one that is not the first ends with no response', () => {
    const gate = createWarmFirst(LIMIT)
    gate.arrive(KEY, 'a', 0)
    gate.arrive(KEY, 'b', 10)
    expect(gate.due(KEY, 'b', 10 + LIMIT)).toBe(true)
    expect(gate.ended(KEY, 'b')).toBeNull()
    expect(gate.arrive(KEY, 'c', 6_000)).toBe('hold')
  })

  it('lets a held one go when it waited the limit, not before, and not as the first', () => {
    const gate = createWarmFirst(LIMIT)
    gate.arrive(KEY, 'a', 0)
    gate.arrive(KEY, 'b', 100)
    expect(gate.due(KEY, 'b', 100 + LIMIT - 1)).toBe(false)
    expect(gate.due(KEY, 'b', 100 + LIMIT)).toBe(true)
    expect(gate.due(KEY, 'b', 100 + LIMIT)).toBe(false)
    // a is still the first one.
    expect(gate.arrive(KEY, 'c', 6_000)).toBe('hold')
    expect(gate.ended(KEY, 'a')).toBe('c')
  })

  it('forgets a held one its caller withdrew, and holds no state for a gate nobody is at', () => {
    const gate = createWarmFirst(LIMIT)
    gate.arrive(KEY, 'a', 0)
    gate.arrive(KEY, 'b', 10)
    gate.withdraw(KEY, 'b')
    expect(gate.started(KEY, 'a', 20, null)).toEqual([])
    expect(gate.size()).toBe(0)
    gate.arrive(KEY, 'c', 30)
    expect(gate.ended(KEY, 'c')).toBeNull()
    expect(gate.size()).toBe(0)
    // What it believes warm is dropped once it ran out.
    gate.arrive(KEY, 'd', 40)
    gate.started(KEY, 'd', 50, 1_000)
    expect(gate.size()).toBe(1)
    gate.arrive('receiver other-layers', 'e', 2_000)
    gate.started('receiver other-layers', 'e', 2_001, null)
    expect(gate.size()).toBe(0)
  })
})

/**
 * The model of the gate (`verification/models/warm-first/WarmFirst.tla`) as the judge of random runs: the upstream
 * makes the beginning readable when the response of a request that went has started; a request that goes before
 * that writes the beginning again.
 */
type Member = 'new' | 'held' | 'sent' | 'started' | 'failed' | 'gone'
function run(gate: WarmFirst, seed: number, members: number, steps: number) {
  let state = seed >>> 0
  const next = (below: number): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below
  }
  const names = Array.from({ length: members }, (_, at) => `m${String(at)}`)
  const of = new Map<string, Member>(names.map(name => [name, 'new']))
  let [now, cold, excused, readable] = [0, 0, 0, false]
  let leader: string | null = null
  const violations: string[] = []
  const go = (name: string): void => {
    of.set(name, 'sent')
    if (!readable) cold += 1
  }
  const check = (after: string): void => {
    if (cold > 1 + excused)
      violations.push(`${after}: written ${String(cold)} times, ${String(excused)} excused`)
    const sent = names.filter(name => of.get(name) === 'sent').length
    if (leader !== null && excused === 0 && !readable && sent > 1)
      violations.push(`${after}: ${String(sent)} on the wire with none answered`)
  }
  for (let step = 0; step < steps; step += 1) {
    const name = names[next(members)] as string
    const kind = next(6)
    const was = of.get(name)
    if (kind === 0 && was === 'new') {
      if (gate.arrive(KEY, name, now) === 'go') {
        go(name)
        leader ??= name
      } else of.set(name, 'held')
    } else if (kind === 1 && was === 'sent') {
      of.set(name, 'started')
      readable = true
      for (const freed of gate.started(KEY, name, now, null)) go(freed)
      if (leader === name) leader = null
    } else if (kind === 2 && was === 'sent') {
      of.set(name, 'failed')
      excused += 1
      const promoted = gate.ended(KEY, name)
      if (leader === name) leader = promoted
      if (promoted !== null) go(promoted)
    } else if (kind === 3 && was === 'held') {
      gate.withdraw(KEY, name)
      of.set(name, 'gone')
    } else if (kind >= 4) now += next(LIMIT)
    for (const held of names.filter(each => of.get(each) === 'held'))
      if (gate.due(KEY, held, now)) {
        excused += 1
        go(held)
      }
    check(`seed ${String(seed)} step ${String(step)}`)
  }
  // Nobody stays held: once the limit has passed for all, none is.
  now += LIMIT
  for (const held of names.filter(each => of.get(each) === 'held'))
    if (gate.due(KEY, held, now)) go(held)
  const stuck = names.filter(name => of.get(name) === 'held')
  if (stuck.length > 0)
    violations.push(`seed ${String(seed)}: ${stuck.join(', ')} still held past the limit`)
  return { violations, distinct: `${String(cold)}/${String(excused)}/${[...of.values()].join('')}` }
}

const SEEDS = Array.from({ length: 400 }, (_, at) => at + 1)

describe('random runs of the gate, judged by its model', () => {
  it('write the beginning once and once more for each failure and each wait that ran out, with one on the wire at a time, and nobody stuck', () => {
    const runs = SEEDS.map(seed => run(createWarmFirst(LIMIT), seed, 2 + (seed % 4), 60))
    console.log(
      `warm-first: ${String(new Set(runs.map(each => each.distinct)).size)} distinct outcomes of ${String(runs.length)} runs`,
    )
    expect(runs.flatMap(each => each.violations)).toEqual([])
    expect(new Set(runs.map(each => each.distinct)).size).toBeGreaterThan(100)
  })

  it('turn red for a gate that lets the held go as soon as the first is on the wire', () => {
    const releaseOnSend = (): WarmFirst => ({ ...createWarmFirst(LIMIT), arrive: () => 'go' })
    const broken = SEEDS.flatMap(seed => run(releaseOnSend(), seed, 2 + (seed % 4), 60).violations)
    expect(broken.some(each => each.includes('written'))).toBe(true)
  })

  it('turn red for a gate with no limit to the wait', () => {
    const noLimit = (): WarmFirst => ({ ...createWarmFirst(LIMIT), due: () => false })
    const broken = SEEDS.flatMap(seed => run(noLimit(), seed, 2 + (seed % 4), 60).violations)
    expect(broken.some(each => each.includes('still held past the limit'))).toBe(true)
  })
})

describe('the gate as a request waits at it', () => {
  function harness() {
    let now = 0
    const sleepers: { until: number; wake: () => void; signal: AbortSignal }[] = []
    const reports: string[] = []
    const gate = createWarmFirstGate({
      limitMs: LIMIT,
      now: () => now,
      sleep: (ms, signal) =>
        new Promise<void>(wake => {
          sleepers.push({ until: now + ms, wake, signal })
        }),
      report: event => reports.push(event.kind),
    })
    const advance = async (ms: number): Promise<void> => {
      now += ms
      for (const each of sleepers.splice(0)) {
        if (each.signal.aborted) continue
        if (each.until <= now) each.wake()
        else sleepers.push(each)
      }
      await new Promise(done => setImmediate(done))
    }
    const settled = async (entering: Promise<void>): Promise<boolean> => {
      let done = false
      void entering.then(() => (done = true))
      await new Promise(tick => setImmediate(tick))
      return done
    }
    return {
      gate,
      advance,
      settled,
      reports,
      pending: () => sleepers.filter(each => !each.signal.aborted).length,
    }
  }
  const live = () => new AbortController().signal

  it('passes the first at once and the held when the first is answered', async () => {
    const { gate, settled, pending } = harness()
    expect(await settled(gate.enter(KEY, 'a', live()))).toBe(true)
    const held = gate.enter(KEY, 'b', live())
    expect(await settled(held)).toBe(false)
    gate.started(KEY, 'a', null)
    expect(await settled(held)).toBe(true)
    expect(pending()).toBe(0)
  })

  it('passes a held one when the first ended with no response, and when the wait ran out', async () => {
    const { gate, advance, settled } = harness()
    await gate.enter(KEY, 'a', live())
    const [b, c] = [gate.enter(KEY, 'b', live()), gate.enter(KEY, 'c', live())]
    gate.ended(KEY, 'a')
    expect([await settled(b), await settled(c)]).toEqual([true, false])
    await advance(LIMIT - 1)
    expect(await settled(c)).toBe(false)
    await advance(1)
    expect(await settled(c)).toBe(true)
  })

  it('passes a held one whose caller gave up, and holds it no longer', async () => {
    const { gate, settled } = harness()
    await gate.enter(KEY, 'a', live())
    const caller = new AbortController()
    const b = gate.enter(KEY, 'b', caller.signal)
    caller.abort()
    expect(await settled(b)).toBe(true)
    expect(gate.started(KEY, 'a', null)).toBeUndefined()
  })

  it('holds a request no longer once its timer let it go, though the clock of the gate stood still', async () => {
    const wakes: (() => void)[] = []
    const gate = createWarmFirstGate({
      limitMs: LIMIT,
      now: () => 0,
      sleep: () => new Promise<void>(wake => void wakes.push(wake)),
    })
    await gate.enter(KEY, 'a', live())
    const b = gate.enter(KEY, 'b', live())
    for (const wake of wakes) wake()
    await b
    // b went: when a ends with no response nobody takes its place, and the next to arrive goes first.
    gate.ended(KEY, 'a')
    let went = false
    void gate.enter(KEY, 'c', live()).then(() => (went = true))
    await new Promise(tick => setImmediate(tick))
    expect(went).toBe(true)
  })

  it('passes every request and says so when the gate itself fails', async () => {
    const reports: string[] = []
    const gate = createWarmFirstGate({
      limitMs: LIMIT,
      now: () => {
        throw new Error('no clock')
      },
      sleep: () => Promise.reject(new Error('no timer')),
      report: event => reports.push(event.kind),
    })
    await gate.enter(KEY, 'a', live())
    await gate.enter(KEY, 'b', live())
    gate.started(KEY, 'a', null)
    gate.ended(KEY, 'b')
    expect(reports).toEqual(['gate-failed', 'gate-failed', 'gate-failed'])
  })

  it('passes a held one when the timer fails, and says so', async () => {
    let now = 0
    const reports: string[] = []
    const gate = createWarmFirstGate({
      limitMs: LIMIT,
      now: () => (now += 1),
      sleep: () => Promise.reject(new Error('no timer')),
      report: event => reports.push(event.kind),
    })
    await gate.enter(KEY, 'a', live())
    await gate.enter(KEY, 'b', live())
    expect(reports).toEqual(['gate-failed'])
  })
})
