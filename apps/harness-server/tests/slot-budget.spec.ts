// The worker slots of one machine as the daemon hands them out: a floor each worker always has, and the rest granted and taken back.
import { describe, expect, it } from 'vitest'
import { SlotBudget, WorkerLimit, budgetOf, type BudgetRule } from '../src/slot-budget.ts'

const RULE: BudgetRule = { total: 12, floor: 3, most: 10 }
const pong = (seq: number, limit: number, used: number, wants = 0) => ({
  control: 'pong',
  budget: { seq, limit, used, wants },
})

describe('the rule of a release for the worker slots of the machine', () => {
  it('is none when the release states none, and the total with the floor and the most of one worker when it does', () => {
    expect(budgetOf({}, { reservedWriterSlots: 4, maxWorkers: 32 })).toBeUndefined()
    expect(
      budgetOf({ workerSlots: { total: 40 } }, { reservedWriterSlots: 4, maxWorkers: 32 }),
    ).toEqual({ total: 40, floor: 5, most: 32 })
  })

  it.each([
    ['a total that is no whole number', { workerSlots: { total: 1.5 } }],
    ['a total of none', { workerSlots: { total: 0 } }],
    ['no total', { workerSlots: {} }],
    ['what is no record', { workerSlots: 9 }],
  ])('is none for %s', (_name, distribution) => {
    expect(budgetOf(distribution, { reservedWriterSlots: 4, maxWorkers: 32 })).toBeUndefined()
  })

  it('fits a number of workers only when each can have its floor', () => {
    expect(SlotBudget.fits(RULE, 4)).toBe(true)
    expect(SlotBudget.fits(RULE, 5)).toBe(false)
  })
})

describe('what the daemon grants at a beat', () => {
  it('is the floor for each worker until one says it waits for slots', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    expect(budget.beat()).toEqual({
      seq: 1,
      grants: new Map([
        [1, 3],
        [2, 3],
      ]),
    })
    budget.said(1, pong(1, 3, 1))
    budget.said(2, pong(1, 3, 0))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 3],
        [2, 3],
      ]),
    )
  })

  it('gives a worker that waits what it waits for out of what is free, and no more than one worker may have', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 4))
    budget.said(2, pong(1, 3, 0))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 7],
        [2, 3],
      ]),
    )
    budget.said(1, pong(2, 7, 7, 9))
    budget.said(2, pong(2, 3, 0))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 9],
        [2, 3],
      ]),
    )
    const tight = new SlotBudget({ total: 30, floor: 3, most: 10 }, [1, 2])
    tight.beat()
    tight.said(1, pong(1, 3, 3, 20))
    expect(tight.beat().grants.get(1)).toBe(10)
  })

  it('does not change the grant of a worker again until that worker answered the beat that changed it', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 2))
    expect(budget.beat().grants.get(1)).toBe(5)
    budget.said(1, pong(1, 3, 3, 4))
    expect(budget.beat().grants.get(1)).toBe(5)
    budget.said(1, pong(3, 5, 5, 1))
    expect(budget.beat().grants.get(1)).toBe(6)
  })

  it('when nothing is free, lowers a worker that waits for nothing to what it uses or its floor, and grants the freed slots only once that worker said its lower limit', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 6))
    budget.said(2, pong(1, 3, 0))
    budget.beat()
    budget.said(1, pong(2, 9, 4, 0))
    budget.said(2, pong(2, 3, 3, 2))
    const asked = budget.beat()
    expect(asked.grants).toEqual(
      new Map([
        [1, 4],
        [2, 3],
      ]),
    )
    budget.said(2, pong(asked.seq, 3, 3, 2))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 4],
        [2, 3],
      ]),
    )
    budget.said(1, pong(asked.seq + 1, 6, 4, 0))
    budget.said(2, pong(asked.seq + 1, 3, 3, 2))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 4],
        [2, 5],
      ]),
    )
  })

  it('never lowers a worker below its floor, nor one that waits for slots itself', () => {
    const budget = new SlotBudget({ total: 6, floor: 3, most: 10 }, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 2))
    budget.said(2, pong(1, 3, 0))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 3],
        [2, 3],
      ]),
    )
    budget.said(2, pong(2, 3, 3, 1))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 3],
        [2, 3],
      ]),
    )
  })

  it('takes a worker that fell back to its floor, and hears nothing a process before the fall still says', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 6))
    const given = budget.beat()
    expect(given.grants.get(1)).toBe(9)
    budget.fell(1)
    budget.said(1, pong(given.seq, 9, 9, 3))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 3],
        [2, 3],
      ]),
    )
    budget.said(2, pong(3, 3, 3, 9))
    expect(budget.beat().grants.get(2)).toBe(9)
  })

  it.each([
    ['no budget', { control: 'pong' }],
    ['a limit that is no count', pong(1, -1, 0)],
    ['a use above its limit', pong(1, 3, 4)],
    ['what is no record', 'pong'],
    ['nothing', null],
  ])('keeps what it knew of a worker that answers with %s', (_name, said) => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 2))
    budget.said(1, said)
    expect(budget.beat().grants.get(1)).toBe(5)
  })
})

describe('the limit a worker keeps', () => {
  it('starts at the floor, rises to what it is granted and no further than the most, and falls to the grant, its use or the floor, whichever is most', () => {
    const limit = new WorkerLimit(RULE)
    expect(limit.now()).toBe(3)
    limit.granted(7, 3)
    expect(limit.now()).toBe(7)
    limit.granted(99, 3)
    expect(limit.now()).toBe(10)
    limit.granted(4, 6)
    expect(limit.now()).toBe(6)
    limit.granted(4, 2)
    expect(limit.now()).toBe(4)
    limit.granted(0, 0)
    expect(limit.now()).toBe(3)
  })
})

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

type Message = Readonly<{ seq: number; grant: number }>

/** A daemon and its workers with the messages between them late by any number of steps, in order for each worker. */
function world(rule: BudgetRule, slots: readonly number[], next: () => number) {
  const budget = new SlotBudget(rule, slots)
  type Working = { limit: WorkerLimit; used: number; wants: number }
  const workers = new Map<number, Working>(
    slots.map(slot => [slot, { limit: new WorkerLimit(rule), used: 0, wants: 0 }]),
  )
  const pings = new Map(slots.map(slot => [slot, [] as Message[]] as const))
  const pongs = new Map(slots.map(slot => [slot, [] as unknown[]] as const))
  const pick = () => slots[Math.floor(next() * slots.length)] as number
  const steps: Readonly<Record<string, () => void>> = {
    beat() {
      const { seq, grants } = budget.beat()
      for (const [slot, grant] of grants) pings.get(slot)?.push({ seq, grant })
    },
    ping() {
      const slot = pick()
      const told = pings.get(slot)?.shift()
      const worker = workers.get(slot)
      if (told === undefined || worker === undefined) return
      worker.limit.granted(told.grant, worker.used)
      const limit = worker.limit.now()
      pongs.get(slot)?.push(pong(told.seq, limit, worker.used, worker.wants))
    },
    pong() {
      const slot = pick()
      const said = pongs.get(slot)?.shift()
      if (said !== undefined) budget.said(slot, said)
    },
    use() {
      const worker = workers.get(pick())
      if (worker === undefined) return
      const full = next() < 0.5
      worker.used = full ? worker.limit.now() : Math.floor(next() * (worker.limit.now() + 1))
      worker.wants = worker.used === worker.limit.now() ? 1 + Math.floor(next() * 3) : 0
    },
    fall() {
      const slot = pick()
      budget.fell(slot)
      workers.set(slot, { limit: new WorkerLimit(rule), used: 0, wants: 0 })
      pings.set(slot, [])
      if (next() < 0.5) pongs.set(slot, [])
    },
  }
  const limits = () => [...workers.values()].map(worker => worker.limit.now())
  return { steps, limits }
}

describe('the slots all workers may use at once', () => {
  it('never exceed the total and never leave a worker below its floor, whatever order beats, answers, uses and falls come in', () => {
    const shapes = new Set<string>()
    let saturated = 0
    for (let seed = 1; seed <= 600; seed += 1) {
      const next = random(seed)
      const slots = [1, 2, 3].slice(0, 2 + Math.floor(next() * 2))
      const total = slots.length * 2 + 1 + Math.floor(next() * 4)
      const rule = { total, floor: 2, most: total }
      const w = world(rule, slots, next)
      const names = ['beat', 'ping', 'pong', 'use']
      const trace: string[] = []
      let full = false
      for (let step = 0; step < 240; step += 1) {
        const name = next() < 0.02 ? 'fall' : (names[Math.floor(next() * names.length)] as string)
        trace.push(name)
        w.steps[name]?.()
        const limits = w.limits()
        const sum = limits.reduce((left, right) => left + right, 0)
        const at = `seed ${String(seed)} step ${String(step)}`
        expect(sum, at).toBeLessThanOrEqual(rule.total)
        expect(Math.min(...limits), at).toBeGreaterThanOrEqual(rule.floor)
        full ||= sum === rule.total
      }
      if (full) saturated += 1
      shapes.add(`${String(total)}/${String(slots.length)}/${trace.slice(0, 16).join('')}`)
    }
    expect(shapes.size).toBeGreaterThan(550)
    expect(saturated).toBeGreaterThan(300)
  })
})
