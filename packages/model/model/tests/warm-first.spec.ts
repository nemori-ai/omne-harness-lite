import { describe, expect, it } from 'vitest'
import { createWarmFirst, createWarmFirstGate, type WarmFirst } from '../src/send/warm-first.ts'

const LIMIT = 5_000
const KEY = 'receiver two-layers'

describe('the gate that lets one first request go before the others that share its beginning', () => {
  it('lets the first to arrive go, and holds those that arrive while it has no response', () => {
    const gate = createWarmFirst()
    expect(gate.arrive(KEY, 'a', 0)).toBe('go')
    expect(gate.arrive(KEY, 'b', 10)).toBe('hold')
    expect(gate.arrive(KEY, 'c', 20)).toBe('hold')
    // Another beginning, or another receiver, is another gate.
    expect(gate.arrive('receiver other-layers', 'd', 30)).toBe('go')
  })

  it('lets all that are held go when the response of one that went has started, and holds nobody after', () => {
    const gate = createWarmFirst()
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
    const gate = createWarmFirst()
    gate.arrive(KEY, 'a', 0)
    gate.started(KEY, 'a', 900, 300_000)
    expect(gate.arrive(KEY, 'b', 1_000)).toBe('go')
    expect(gate.arrive(KEY, 'c', 1_001)).toBe('go')
    expect(gate.arrive(KEY, 'd', 300_900)).toBe('go')
    expect(gate.arrive(KEY, 'e', 300_901)).toBe('hold')
  })

  it('frees nobody for a late answer of one that had ended, unless it tells of an entry that lives', () => {
    const gate = createWarmFirst()
    for (const member of ['a', 'b', 'c']) gate.arrive(KEY, member, 0)
    gate.ended(KEY, 'a')
    expect(gate.started(KEY, 'a', 10, null)).toEqual([])
    expect(gate.arrive(KEY, 'd', 20)).toBe('hold')
    expect(gate.started(KEY, 'a', 30, 300_000)).toEqual(['c', 'd'])
  })

  it('puts the one held longest in the place of a first one that ended with no response, and nobody when none is held', () => {
    const gate = createWarmFirst()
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

  it('lets the one held longest go each time the limit runs out, and nobody when none is held', () => {
    const gate = createWarmFirst()
    for (const member of ['a', 'b', 'c']) gate.arrive(KEY, member, 0)
    expect([gate.over(KEY), gate.over(KEY), gate.over(KEY)]).toEqual(['b', 'c', null])
    expect(gate.over('receiver other-layers')).toBeNull()
  })

  it('puts nobody in the place of one that failed while another is out, and frees all when that one is answered', () => {
    const gate = createWarmFirst()
    for (const member of ['a', 'b', 'c', 'd']) gate.arrive(KEY, member, 0)
    expect(gate.over(KEY)).toBe('b')
    expect(gate.ended(KEY, 'a')).toBeNull()
    expect(gate.arrive(KEY, 'e', 6_000)).toBe('hold')
    expect(gate.started(KEY, 'b', 7_000, null)).toEqual(['c', 'd', 'e'])
    const other = createWarmFirst()
    for (const member of ['a', 'b', 'c']) other.arrive(KEY, member, 0)
    other.over(KEY)
    other.ended(KEY, 'a')
    expect(other.ended(KEY, 'b')).toBe('c')
  })

  it('forgets a held one its caller withdrew, and holds no state for a gate nobody is at', () => {
    const gate = createWarmFirst()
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
  let [now, turn, cold, excused, readable] = [0, 0, 0, 0, false]
  const violations: string[] = []
  const all = (state: Member): string[] => names.filter(name => of.get(name) === state)
  const go = (name: string): void => {
    of.set(name, 'sent')
    if (!readable) cold += 1
  }
  const overdue = (): void => {
    if (all('held').length === 0 || now < turn + LIMIT) return
    const one = gate.over(KEY)
    turn = now
    if (one === null) return
    excused += 1
    go(one)
  }
  const check = (after: string): void => {
    if (cold > 1 + excused)
      violations.push(`${after}: written ${String(cold)} times, ${String(excused)} excused`)
    const sent = all('sent').length
    if (excused === 0 && !readable && sent > 1)
      violations.push(`${after}: ${String(sent)} on the wire with none answered`)
  }
  for (let step = 0; step < steps; step += 1) {
    const name = names[next(members)] as string
    const kind = next(6)
    const was = of.get(name)
    if (kind === 0 && was === 'new') {
      if (gate.arrive(KEY, name, now) === 'go') go(name)
      else {
        if (all('held').length === 0) turn = now
        of.set(name, 'held')
      }
    } else if (kind === 1 && was === 'sent') {
      of.set(name, 'started')
      readable = true
      for (const freed of gate.started(KEY, name, now, 900_000)) go(freed)
    } else if (kind === 2 && was === 'sent') {
      of.set(name, 'failed')
      excused += 1
      const promoted = gate.ended(KEY, name)
      if (promoted !== null) {
        turn = now
        go(promoted)
      }
    } else if (kind === 3 && was === 'held') {
      gate.withdraw(KEY, name)
      of.set(name, 'gone')
    } else if (kind >= 4) now += next(LIMIT)
    overdue()
    check(`seed ${String(seed)} step ${String(step)}`)
  }
  // Nobody stays held: a limit for each frees them all.
  for (const _ of names) {
    now += LIMIT
    overdue()
  }
  const stuck = names.filter(name => of.get(name) === 'held')
  if (stuck.length > 0)
    violations.push(`seed ${String(seed)}: ${stuck.join(', ')} still held past a limit for each`)
  return { violations, distinct: `${String(cold)}/${String(excused)}/${[...of.values()].join('')}` }
}

const SEEDS = Array.from({ length: 400 }, (_, at) => at + 1)

describe('random runs of the gate, judged by its model', () => {
  it('write the beginning once and once more for each failure and each wait that ran out, with one on the wire at a time, and nobody stuck', () => {
    const runs = SEEDS.map(seed => run(createWarmFirst(), seed, 2 + (seed % 4), 60))
    console.log(
      `warm-first: ${String(new Set(runs.map(each => each.distinct)).size)} distinct outcomes of ${String(runs.length)} runs`,
    )
    expect(runs.flatMap(each => each.violations)).toEqual([])
    expect(new Set(runs.map(each => each.distinct)).size).toBeGreaterThan(100)
  })

  it('turn red for a gate that lets the held go as soon as the first is on the wire', () => {
    const releaseOnSend = (): WarmFirst => ({ ...createWarmFirst(), arrive: () => 'go' })
    const broken = SEEDS.flatMap(seed => run(releaseOnSend(), seed, 2 + (seed % 4), 60).violations)
    expect(broken.some(each => each.includes('written'))).toBe(true)
  })

  it('turn red for a gate with no limit to the wait', () => {
    const noLimit = (): WarmFirst => ({ ...createWarmFirst(), over: () => null })
    const broken = SEEDS.flatMap(seed => run(noLimit(), seed, 2 + (seed % 4), 60).violations)
    expect(broken.some(each => each.includes('still held past a limit for each'))).toBe(true)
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

  it('counts the limit anew when another took the place of the first, and no more once nobody is held', async () => {
    const { gate, advance, settled, pending } = harness()
    await gate.enter(KEY, 'a', live())
    const caller = new AbortController()
    const [b, c] = [gate.enter(KEY, 'b', live()), gate.enter(KEY, 'c', caller.signal)]
    await advance(LIMIT - 1)
    gate.ended(KEY, 'a')
    await b
    await advance(1)
    expect([await settled(c), pending()]).toEqual([false, 1])
    caller.abort()
    expect([await settled(c), pending()]).toEqual([true, 0])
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
    // b went and is out in its turn: once both end with no response, the next to arrive goes first.
    gate.ended(KEY, 'a')
    gate.ended(KEY, 'b')
    let went = false
    void gate.enter(KEY, 'c', live()).then(() => (went = true))
    await new Promise(tick => setImmediate(tick))
    expect(went).toBe(true)
  })

  it('counts the limit anew for those still held after one went by it', async () => {
    const { gate, advance, settled, pending } = harness()
    await gate.enter(KEY, 'a', live())
    const [b, c] = [gate.enter(KEY, 'b', live()), gate.enter(KEY, 'c', live())]
    await advance(LIMIT)
    expect([await settled(b), await settled(c), pending()]).toEqual([true, false, 1])
    await advance(LIMIT - 1)
    expect(await settled(c)).toBe(false)
    await advance(1)
    expect([await settled(c), pending()]).toEqual([true, 0])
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
