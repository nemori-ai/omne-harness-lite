// The worker slots of one machine as the daemon hands them out: a floor each worker always has, and the rest granted and taken back.
import { describe, expect, it } from 'vitest'
import {
  OwnSlots,
  SlotBudget,
  budgetFor,
  WorkerLimit,
  budgetOf,
  unfitOf,
  type BudgetRule,
} from '../src/slot-budget.ts'

const RULE: BudgetRule = { total: 12, floor: 3, most: 10, share: 3 }
const SHARED: BudgetRule = { ...RULE, share: 5 }
const pong = (seq: number, limit: number, used: number, wants = 0) => ({
  control: 'pong',
  budget: { seq, limit, used, wants },
})

describe('the rule of a release for the worker slots of the machine', () => {
  it('is none when the release states none, and the total with the floor and the most of one worker when it does', () => {
    expect(budgetOf({}, { reservedWriterSlots: 4, maxWorkers: 32 })).toBeUndefined()
    expect(
      budgetOf({ workerSlots: { total: 40 } }, { reservedWriterSlots: 4, maxWorkers: 32 }),
    ).toEqual({ total: 40, floor: 5, most: 32, share: 32 })
  })

  it('gives each of its workers an even share of the total, and no more than the most of one worker', () => {
    const row = { reservedWriterSlots: 4, maxWorkers: 32 }
    const shareOf = (total: number, workers: number) =>
      budgetOf({ workerSlots: { total } }, row, workers)?.share
    expect([shareOf(40, 2), shareOf(41, 2), shareOf(11, 2), shareOf(100, 2)]).toEqual([
      20, 20, 5, 32,
    ])
  })

  it.each([
    ['a total that is no whole number', { workerSlots: { total: 1.5 } }],
    ['a total of none', { workerSlots: { total: 0 } }],
    ['no total', { workerSlots: {} }],
    ['what is no record', { workerSlots: 9 }],
  ])('is none for %s', (_name, distribution) => {
    expect(budgetOf(distribution, { reservedWriterSlots: 4, maxWorkers: 32 })).toBeUndefined()
  })

  it('is none when the storage row does not state its slots for writers and its most as whole numbers', () => {
    const stated = { workerSlots: { total: 40 } }
    expect(budgetOf(stated, { reservedWriterSlots: 4 })).toBeUndefined()
    expect(budgetOf(stated, { reservedWriterSlots: '4', maxWorkers: 32 })).toBeUndefined()
    expect(budgetOf(stated, null)).toBeUndefined()
  })

  it('says why a number of workers does not fit, naming the total, the workers and the floor', () => {
    expect(unfitOf(RULE, 4)).toBeUndefined()
    expect(unfitOf(RULE, 5)).toBe(
      'workerSlots.total is 12, and 5 workers need at least 15: each always has 3',
    )
    expect(unfitOf(undefined, 99)).toBeUndefined()
  })

  it('fits a number of workers only when each can have its floor', () => {
    expect(SlotBudget.fits(RULE, 4)).toBe(true)
    expect(SlotBudget.fits(RULE, 5)).toBe(false)
  })
})

/** A worker is at rest once its last three answers all said that it waits for nothing. */
const rested = (budget: SlotBudget, slot: number, said: unknown): void => {
  for (let answers = 0; answers < 3; answers += 1) budget.said(slot, said)
}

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
    const tight = new SlotBudget({ total: 30, floor: 3, most: 10, share: 3 }, [1, 2])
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

  it('when nothing is free, lowers a worker that waits for nothing by what the others still wait for, and grants the freed slots only once that worker said its lower limit', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 6))
    budget.said(2, pong(1, 3, 0))
    budget.beat()
    rested(budget, 1, pong(2, 9, 4, 0))
    budget.said(2, pong(2, 3, 3, 2))
    const asked = budget.beat()
    expect(asked.grants).toEqual(
      new Map([
        [1, 7],
        [2, 3],
      ]),
    )
    budget.said(2, pong(asked.seq, 3, 3, 2))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 7],
        [2, 3],
      ]),
    )
    budget.said(1, pong(asked.seq + 1, 7, 4, 0))
    budget.said(2, pong(asked.seq + 1, 3, 3, 2))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 7],
        [2, 5],
      ]),
    )
  })

  it('lowers no further than what the worker uses or its floor, and takes from the worker with the most at rest', () => {
    const budget = new SlotBudget({ total: 18, floor: 3, most: 10, share: 3 }, [1, 2, 3])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 4))
    budget.said(2, pong(1, 3, 3, 5))
    budget.beat()
    rested(budget, 1, pong(2, 7, 6, 0))
    rested(budget, 2, pong(2, 8, 4, 0))
    budget.said(3, pong(2, 3, 3, 9))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 7],
        [2, 4],
        [3, 3],
      ]),
    )
  })

  it('tops a worker up to its share without being asked, out of what is free, also after it fell', () => {
    const budget = new SlotBudget(SHARED, [1, 2])
    const even = new Map([
      [1, 5],
      [2, 5],
    ])
    expect(budget.beat().grants).toEqual(even)
    budget.said(2, pong(1, 5, 0))
    budget.fell(1)
    expect(budget.beat().grants).toEqual(even)
  })

  it('serves the workers in the order of their slots, whatever order they were named in', () => {
    const budget = new SlotBudget({ ...RULE, total: 7 }, [2, 1])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 1))
    budget.said(2, pong(1, 3, 3, 1))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 4],
        [2, 3],
      ]),
    )
  })

  it('grants to a worker that waits in the same beat in which another has not answered its changed grant yet', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 2))
    budget.beat()
    budget.said(2, pong(2, 3, 3, 1))
    expect(budget.beat().grants).toEqual(
      new Map([
        [1, 5],
        [2, 4],
      ]),
    )
  })

  it('takes nothing back for a worker that waits but already has the most one worker may have', () => {
    const budget = new SlotBudget({ total: 20, floor: 3, most: 10, share: 3 }, [1, 2, 3])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 9))
    budget.said(2, pong(1, 3, 3, 4))
    const given = budget.beat()
    expect([given.grants.get(1), given.grants.get(2)]).toEqual([10, 7])
    budget.said(1, pong(given.seq, 10, 10, 5))
    rested(budget, 2, pong(given.seq, 7, 3))
    expect(budget.beat().grants.get(2)).toBe(7)
  })

  it('lends the unused share of a worker at rest to one that waits, and gives it back the same way', () => {
    const budget = new SlotBudget({ ...SHARED, total: 10 }, [1, 2])
    budget.beat()
    rested(budget, 1, pong(1, 5, 1))
    budget.said(2, pong(1, 5, 5, 2))
    const lent = budget.beat()
    expect(lent.grants.get(1)).toBe(3)
    budget.said(1, pong(lent.seq, 3, 1))
    budget.said(2, pong(lent.seq, 5, 5, 2))
    const taken = budget.beat()
    expect(taken.grants).toEqual(
      new Map([
        [1, 3],
        [2, 7],
      ]),
    )
    budget.said(1, pong(taken.seq, 3, 3, 1))
    rested(budget, 2, pong(taken.seq, 7, 2))
    const back = budget.beat()
    expect(back.grants.get(2)).toBe(6)
  })

  it('takes nothing back from a worker that waited for slots in one of its last three answers, though it has slots it does not use now', () => {
    const budget = new SlotBudget({ ...RULE, total: 7 }, [1, 2])
    budget.beat()
    budget.said(1, pong(1, 3, 3, 1))
    const given = budget.beat()
    expect(given.grants.get(1)).toBe(4)
    const kept = new Map([
      [1, 4],
      [2, 3],
    ])
    for (let answers = 0; answers < 2; answers += 1) {
      budget.said(1, pong(given.seq, 4, 3, 0))
      budget.said(2, pong(given.seq, 3, 3, 1))
      expect(budget.beat().grants).toEqual(kept)
    }
    budget.said(1, pong(given.seq, 4, 3, 0))
    budget.said(2, pong(given.seq, 3, 3, 1))
    expect(budget.beat().grants.get(1)).toBe(3)
  })

  it('never lowers a worker below its floor, nor one that waits for slots itself', () => {
    const budget = new SlotBudget({ total: 6, floor: 3, most: 10, share: 3 }, [1, 2])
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
    ['no number of the beat', { control: 'pong', budget: { limit: 9, used: 3, wants: 9 } }],
    [
      'a limit that is no number',
      { control: 'pong', budget: { seq: 1, limit: '9', used: 3, wants: 9 } },
    ],
    [
      'a use that is no number',
      { control: 'pong', budget: { seq: 1, limit: 9, used: '3', wants: 9 } },
    ],
    ['a wait below none', pong(1, 9, 3, -1)],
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
      const even = Math.max(2, Math.floor(total / slots.length))
      const rule = { total, floor: 2, most: total, share: next() < 0.5 ? even : 2 }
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

describe('what the daemon tells each worker at a beat', () => {
  it('is its grant with the number of the beat, the floor and the most', () => {
    const budget = new SlotBudget(RULE, [1, 2])
    budget.turn()
    budget.said(1, pong(1, 3, 3, 2))
    expect(budget.turn()).toEqual(
      new Map([
        [1, { seq: 2, grant: 5, floor: 3, most: 10 }],
        [2, { seq: 2, grant: 3, floor: 3, most: 10 }],
      ]),
    )
  })
})

describe('a worker that keeps its storage to what the daemon grants', () => {
  const asked = (seq: number, grant: number) => ({ seq, grant, floor: 3, most: 10 })
  function storage(used: number, waiting: number) {
    const limits: number[] = []
    const now = { used, waiting }
    const slots = {
      state: () => ({ limit: limits.at(-1) ?? 3, ...now }),
      limit: (most: number) => Promise.resolve(void limits.push(most)),
    }
    return { slots, limits, now }
  }

  it('says nothing of slots, and changes no limit, where the daemon asks nothing or its storage has none to keep', () => {
    const { slots, limits } = storage(2, 0)
    const none = new OwnSlots()
    expect(none.beat(asked(1, 5))).toEqual({})
    none.holds(slots)
    expect(none.beat(undefined)).toEqual({})
    expect(none.told()).toBeNull()
    expect(limits).toEqual([])
  })

  it.each([
    ['no number of the beat', { grant: 5, floor: 3, most: 10 }],
    ['a grant below none', { seq: 1, grant: -1, floor: 3, most: 10 }],
    ['a floor that is no whole number', { seq: 1, grant: 5, floor: 2.5, most: 10 }],
    ['no most', { seq: 1, grant: 5, floor: 3 }],
  ])('says nothing when it is asked with %s', (_name, said) => {
    const { slots, limits } = storage(2, 0)
    const own = new OwnSlots()
    own.holds(slots)
    expect(own.beat(said)).toEqual({})
    expect(limits).toEqual([])
  })

  it('takes a greater grant at once, and tells its limit, what it uses and how many waited under the number of the beat', () => {
    const { slots, limits } = storage(3, 2)
    const own = new OwnSlots()
    own.holds(slots)
    expect(own.beat(asked(1, 3))).toEqual({ budget: { seq: 1, limit: 3, used: 3, wants: 2 } })
    expect(own.beat(asked(2, 5))).toEqual({ budget: { seq: 2, limit: 5, used: 3, wants: 2 } })
    expect(limits).toEqual([3, 5])
    expect(own.told()).toEqual({ seq: 2, limit: 5, used: 3, wants: 2 })
  })

  it('gives a smaller grant to its storage at once, and tells a limit no lower than what it still uses', () => {
    const { slots, limits, now } = storage(6, 0)
    const own = new OwnSlots()
    own.holds(slots)
    own.beat(asked(1, 7))
    expect(own.beat(asked(2, 4))).toEqual({ budget: { seq: 2, limit: 6, used: 6, wants: 0 } })
    now.used = 4
    expect(own.beat(asked(3, 4))).toEqual({ budget: { seq: 3, limit: 4, used: 4, wants: 0 } })
    expect(limits).toEqual([7, 4, 4])
  })
})

describe('the budget of a daemon', () => {
  it('grants nothing and tells the workers nothing where the release states no rule, whatever they answer', () => {
    const none = budgetFor(undefined, [1, 2])
    none.said(1, pong(1, 3, 3, 9))
    none.fell(2)
    expect(none.turn()).toEqual(new Map())
  })

  it('is the one that grants where the release states a rule', () => {
    expect(budgetFor(RULE, [1, 2]).turn().get(2)).toEqual({ seq: 1, grant: 3, floor: 3, most: 10 })
  })
})

describe('the worker slots of slots that start as they are needed', () => {
  it('grant a slot that never ran nothing and keep its floor for it, so the total holds once it starts', () => {
    const budget = new SlotBudget(RULE, [1, 2, 3], [1])
    expect([...budget.turn().keys()]).toEqual([1])
    budget.said(1, pong(1, 3, 3, 7))
    expect(budget.turn().get(1)?.grant).toBe(6)
    budget.started(2)
    const grants = budget.turn()
    expect([grants.get(1)?.grant, grants.get(2)?.grant, grants.has(3)]).toEqual([6, 3, false])
  })
})
