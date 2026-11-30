import { describe, expect, it } from 'vitest'
import {
  boundsHold,
  deadlineOf,
  hostDecision,
  nextAllowed,
  type Batch,
  type Due,
  type HostDecision,
  type Instant,
  type StrategyAnswer,
  type WakeCeiling,
} from '@omne-harness/notification-contract'

const TICK = 1000
const BASE = Date.parse('2026-11-30T00:00:00.000Z')
const at = (tick: number): Instant => new Date(BASE + tick * TICK).toISOString() as Instant
const tickOf = (instant: Instant): number => (Date.parse(instant) - BASE) / TICK

/** A seeded generator: the same seed gives the same run, so a failure names the run that shows it. */
function generator(seed: number) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
  return { next, int, chance: (p: number) => next() < p }
}

type Item = { id: string; batch: string; arrivedAt: number; reminded: boolean; done: boolean }
type Step = Readonly<{
  now: number
  due: readonly Due[]
  decision: HostDecision
  input: string
}>
type Run = Readonly<{
  seed: number
  ceiling: WakeCeiling
  holds: boolean
  switchAt: number | null
  boundsBefore: readonly Batch[]
  boundsAfter: readonly Batch[]
  items: readonly Item[]
  steps: readonly Step[]
  units: readonly number[]
  /** After each tick: the deadlines of what was still pending, by tick. */
  leftAfter: readonly Readonly<{ now: number; deadlines: readonly number[] }>[]
}>

const BATCHES = ['now', 'soon', 'later'] as const
const HORIZON = 40

/** One recipient over HORIZON ticks. The kind is the adversary; the host is looked at when it asked to be, or when something changed. */
function simulate(seed: number, wellFormed: boolean): Run {
  const random = generator(seed)
  const window = random.int(1, 4)
  const ceiling: WakeCeiling = { windowMs: window * TICK, max: random.int(1, 3) }
  const boundOf = () => (wellFormed ? random.int(window, window + 6) : random.int(0, window + 3))
  const boundsBefore = BATCHES.map(name => ({ name, boundMs: boundOf() * TICK }))
  const boundsAfter = BATCHES.map(name => ({ name, boundMs: boundOf() * TICK }))
  const switchTick = random.chance(0.7) ? random.int(1, HORIZON - 5) : null
  const items: Item[] = []
  const steps: Step[] = []
  const units: number[] = []
  const leftAfter: { now: number; deadlines: number[] }[] = []
  let lookAt: number | null = null
  for (let now = 0; now < HORIZON; now += 1) {
    let changed = false
    for (let n = random.int(0, 2); n > 0 && random.chance(0.6); n -= 1) {
      const batch = BATCHES[random.int(0, BATCHES.length - 1)]!
      items.push({
        id: `n${String(items.length)}`,
        batch,
        arrivedAt: now,
        reminded: false,
        done: false,
      })
      changed = true
    }
    for (const item of items)
      if (!item.done && random.chance(0.05)) {
        item.done = true
        changed = true
      }
    if (now === switchTick) changed = true
    const switched = switchTick !== null && now >= switchTick
    const batches = switched ? boundsAfter : boundsBefore
    const strategy = { since: at(switched ? switchTick! : 0) }
    const pending = () => items.filter(item => !item.done && !item.reminded)
    const dueOf = (): Due[] =>
      pending().map(item => ({
        id: item.id,
        deadline: deadlineOf(
          { acceptedAt: at(item.arrivedAt), batch: item.batch },
          strategy,
          batches,
        )!,
      }))
    if (changed || (lookAt !== null && lookAt <= now)) {
      const due = dueOf()
      const remind = random.chance(0.5)
        ? due.filter(() => random.chance(0.4)).map(each => each.id)
        : []
      const answer: StrategyAnswer = {
        remind,
        askAgainAt: random.chance(0.5) ? at(now + random.int(1, 8)) : null,
      }
      const unitsInWindow = units.map(at)
      const decision = hostDecision({ now: at(now), due, ceiling, unitsInWindow, answer })
      steps.push({
        now,
        due,
        decision,
        input: JSON.stringify([now, due, ceiling, units, answer]),
      })
      if (decision.form !== null) {
        units.push(now)
        for (const item of items) if (decision.form.includes(item.id)) item.reminded = true
      }
      lookAt = decision.lookAt === null ? null : tickOf(decision.lookAt)
    }
    leftAfter.push({ now, deadlines: dueOf().map(each => tickOf(each.deadline)) })
  }
  const holds = boundsHold(boundsBefore, ceiling) && boundsHold(boundsAfter, ceiling)
  return {
    seed,
    ceiling,
    holds,
    switchAt: switchTick,
    boundsBefore,
    boundsAfter,
    items,
    steps,
    units,
    leftAfter,
  }
}

const RUNS = 400

/** Runs the property over many seeds; a failure names its seed. Answers how many distinct inputs the host was given. */
function forRuns(wellFormed: boolean, property: (run: Run) => void): number {
  const inputs = new Set<string>()
  for (let seed = 1; seed <= RUNS; seed += 1) {
    const run = simulate(seed, wellFormed)
    for (const step of run.steps) inputs.add(step.input)
    try {
      property(run)
    } catch (error) {
      throw new Error(`seed ${String(seed)}: ${(error as Error).message}`, { cause: error })
    }
  }
  return inputs.size
}

const report = (name: string, distinct: number) => {
  process.stdout.write(`${name}: ${String(distinct)} distinct host inputs\n`)
  expect(distinct).toBeGreaterThan(2000)
}

describe('the host of an attention strategy against an adversary kind (AttentionHost)', () => {
  it('DeadlineFeasible: when a deadline is reached and the bounds hold, the host forms a unit', () => {
    const distinct = forRuns(true, run => {
      expect(run.holds).toBe(true)
      for (const step of run.steps) {
        const overdue = step.due.filter(each => tickOf(each.deadline) <= step.now)
        if (overdue.length === 0) continue
        expect({ now: step.now, form: step.decision.form }, JSON.stringify(step.input)).toEqual({
          now: step.now,
          form: expect.arrayContaining(overdue.map(each => each.id)),
        })
      }
    })
    report('DeadlineFeasible', distinct)
  })

  it('Bounded: once time has moved on, nothing pending is past its deadline', () => {
    const distinct = forRuns(true, run => {
      for (const { now, deadlines } of run.leftAfter)
        expect(
          deadlines.filter(deadline => deadline <= now),
          `after tick ${String(now)}`,
        ).toEqual([])
    })
    report('Bounded', distinct)
  })

  it('CapRespected: no window holds more units than the wake ceiling', () => {
    const distinct = forRuns(false, run => {
      const window = run.ceiling.windowMs / TICK
      for (let t = 0; t < HORIZON; t += 1) {
        const inside = run.units.filter(unit => unit <= t && unit > t - window)
        expect(inside.length, `window ending at ${String(t)}`).toBeLessThanOrEqual(run.ceiling.max)
      }
      expect(new Set(run.units).size).toBe(run.units.length)
    })
    report('CapRespected', distinct)
  })

  it('Promised: a pending deadline is what the current strategy promises from arrival or the switch', () => {
    const distinct = forRuns(true, run => {
      for (const step of run.steps) {
        const switched = run.switchAt !== null && step.now >= run.switchAt
        const bounds = switched ? run.boundsAfter : run.boundsBefore
        const from = switched ? run.switchAt! : 0
        for (const each of step.due) {
          const item = run.items.find(one => one.id === each.id)!
          const bound = bounds.find(batch => batch.name === item.batch)!.boundMs / TICK
          expect(tickOf(each.deadline), each.id).toBe(Math.max(item.arrivedAt, from) + bound)
        }
      }
    })
    report('Promised', distinct)
  })
})

describe('the host decision, case by case', () => {
  const ceiling: WakeCeiling = { windowMs: 2 * TICK, max: 1 }
  const hold: StrategyAnswer = { remind: [], askAgainAt: null }

  it('with nothing pending, forms nothing and asks to look at nothing', () => {
    expect(
      hostDecision({
        now: at(5),
        due: [],
        ceiling,
        unitsInWindow: [],
        answer: { remind: [], askAgainAt: at(9) },
      }),
    ).toEqual({ form: null, lookAt: null })
  })

  it('when allowed, forms what is due, what the kind asked for, and what would expire before the next allowed wake', () => {
    const due: Due[] = [
      { id: 'reached', deadline: at(5) },
      { id: 'asked', deadline: at(20) },
      { id: 'expiring', deadline: at(6) },
      { id: 'later', deadline: at(9) },
    ]
    const answer = { remind: ['asked', 'unknown'], askAgainAt: at(12) }
    expect(hostDecision({ now: at(5), due, ceiling, unitsInWindow: [], answer })).toEqual({
      form: ['reached', 'asked', 'expiring'],
      lookAt: at(9),
    })
  })

  it('when the window is full, forms nothing and looks again at the next allowed wake', () => {
    const due: Due[] = [{ id: 'reached', deadline: at(5) }]
    expect(
      hostDecision({ now: at(5), due, ceiling, unitsInWindow: [at(4)], answer: hold }),
    ).toEqual({
      form: null,
      lookAt: at(6),
    })
    expect(nextAllowed(at(5), ceiling, [at(4)])).toBe(at(6))
  })

  it('when the kind holds everything, looks again at the earlier of what it asked and the earliest deadline', () => {
    const due: Due[] = [
      { id: 'a', deadline: at(9) },
      { id: 'b', deadline: at(7) },
    ]
    const answer = (askAgainAt: Instant | null) => ({ remind: [], askAgainAt })
    expect(
      hostDecision({ now: at(5), due, ceiling, unitsInWindow: [], answer: answer(at(6)) }),
    ).toEqual({
      form: null,
      lookAt: at(6),
    })
    expect(
      hostDecision({ now: at(5), due, ceiling, unitsInWindow: [], answer: answer(at(8)) }),
    ).toEqual({
      form: null,
      lookAt: at(7),
    })
    expect(
      hostDecision({ now: at(5), due, ceiling, unitsInWindow: [], answer: answer(null) }),
    ).toEqual({
      form: null,
      lookAt: at(7),
    })
  })

  it('counts the deadline from the later of arrival and the switch', () => {
    const batches: Batch[] = [{ name: 'b', boundMs: 3 * TICK }]
    expect(deadlineOf({ acceptedAt: at(2), batch: 'b' }, { since: at(5) }, batches)).toBe(at(8))
    expect(deadlineOf({ acceptedAt: at(6), batch: 'b' }, { since: at(5) }, batches)).toBe(at(9))
    expect(deadlineOf({ acceptedAt: at(6), batch: 'x' }, { since: at(5) }, batches)).toBeNull()
    expect(boundsHold(batches, { windowMs: 3 * TICK, max: 1 })).toBe(true)
    expect(boundsHold(batches, { windowMs: 4 * TICK, max: 1 })).toBe(false)
    expect(boundsHold(batches, null)).toBe(true)
  })
})
