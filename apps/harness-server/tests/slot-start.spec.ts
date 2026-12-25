// The door's placing of units read as SlotStart (docs/architecture/verification/slot-start): random calls, sessions made,
// starts, falls, runs that end or begin on their own, idling and daemon restarts, against the real UnitPlacing. Each
// rule the model drops in a bad-*.cfg turns it red here too.
import { describe, expect, it } from 'vitest'
import { UnitPlacing, type UnitCall } from '../src/unit-placing.ts'
import type { SlotStatus } from '../src/route-table.ts'

const SLOTS = [1, 2, 3]
const UNITS = ['u1', 'u2', 'u3', 'u4', 'u5']
const STEPS = 90

type Bad = 'no-start-named' | 'no-spawn' | 'count-held' | 'stay' | 'no-gate' | 'no-ask' | undefined

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return state / 2 ** 32
  }
}

type Asked = Readonly<{ unit: string; slot: number; answer: (gone: boolean) => void }>
type Waiting = Readonly<{ unit: string }>
type Starting = Readonly<{ up: Promise<boolean>; came: (up: boolean) => void }>

const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

/** One daemon, its workers and the ledger, driven by a seed; `bad` drops one rule of the door or of a worker. */
async function run(seed: number, busy: number, bad: Bad) {
  const next = random(seed)
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)] as T
  const violations: string[] = []
  const did: string[] = []
  const status = new Map<number, SlotStatus>(SLOTS.map(slot => [slot, slot === 1 ? 'up' : 'cold']))
  const of = (slot: number): SlotStatus => status.get(slot) ?? 'cold'
  const keeper = new Map<string, number>()
  const working = new Set<string>()
  /** The calls at the door, two for one unit at most, and those of them that wait for a slot to come up. */
  const waiting = new Set<Waiting>()
  const forStart = new Set<Waiting>()
  /** Kept by a slot that fell: what such a unit had under way is there, so its next call goes there, full or not. */
  const homing = new Set<string>()
  const asked = new Map<string, Asked>()
  const starting = new Map<number, Starting>()

  const works = (slot: number, but?: string): number =>
    [...keeper].filter(([unit, at]) => at === slot && working.has(unit) && unit !== but).length
  const callsOf = (unit: string): number => [...waiting].filter(each => each.unit === unit).length
  const room = (but: string): boolean =>
    SLOTS.some(slot => (of(slot) === 'up' ? works(slot, but) < busy : of(slot) === 'cold')) ||
    SLOTS.filter(slot => of(slot) === 'starting').length * busy > forStart.size

  const start = (slot: number): Promise<boolean> => {
    const known = starting.get(slot)
    if (known !== undefined) return known.up
    if (of(slot) !== 'cold') return Promise.resolve(of(slot) === 'up')
    const named = [...keeper].some(([unit, at]) => at === slot && callsOf(unit) > 0)
    if (named && bad === 'no-start-named') return new Promise(() => undefined)
    if (!named && SLOTS.some(each => of(each) === 'up' && works(each) < busy))
      violations.push(`idle spawn of ${String(slot)}`)
    status.set(slot, 'starting')
    const { promise, resolve } = Promise.withResolvers<boolean>()
    starting.set(slot, { up: promise, came: resolve })
    return promise
  }

  const make = (): UnitPlacing =>
    new UnitPlacing({
      slots: SLOTS,
      status: slot => (bad === 'no-spawn' && of(slot) === 'cold' ? 'down' : of(slot)),
      start,
      busyAt: busy,
      leave: (slot, unit) =>
        new Promise(answer => {
          asked.set(unit, { unit, slot, answer })
        }),
      adopt: () => undefined,
      write: () => undefined,
      interruptions: { handed: () => undefined, isolated: () => false, pauseOf: () => undefined },
    })
  let placing = make()
  let life = 0

  const keeps = (slot: number, unit: string, told: boolean): void => {
    keeper.set(unit, slot)
    if (told) placing.held(slot, unit)
    if (bad === 'count-held') placing.ran(slot, unit, true)
  }
  const runs = (slot: number, unit: string, on: boolean): void => {
    if (on) working.add(unit)
    else working.delete(unit)
    if (on || bad !== 'count-held') placing.ran(slot, unit, on)
  }

  const answers = ({ unit, slot, answer }: Asked): void => {
    asked.delete(unit)
    const here = keeper.get(unit) === slot && of(slot) === 'up'
    if (here && working.has(unit) && bad !== 'no-ask') return answer(false)
    if (here && working.has(unit)) violations.push(`cut ${unit} off`)
    if (here) {
      keeper.delete(unit)
      placing.released(slot, unit)
    }
    answer(of(slot) === 'up')
  }

  /** What the front does with one call, over the workers of this world. */
  const serve = async (one: Waiting): Promise<void> => {
    const { unit } = one
    const mine = life
    let call: UnitCall = {
      unit,
      commits: true,
      ...(bad === 'stay' ? { stays: true as const } : {}),
    }
    let mayStay = false
    for (let tries = 0; life === mine;) {
      const slipped = bad === 'no-gate' && asked.has(unit)
      const chosen = slipped ? SLOTS.find(slot => of(slot) === 'up') : placing.choose(call)
      if (chosen === undefined || chosen === 'returning') {
        await turn()
        continue
      }
      if (typeof chosen === 'object') {
        if (!asked.has(unit)) forStart.add(one)
        const came = await chosen.until
        forStart.delete(one)
        if (came) continue
        if (chosen.elseStays !== true) return void waiting.delete(one)
        call = { ...call, stays: true }
        mayStay = true
        continue
      }
      if (asked.has(unit)) violations.push(`slipped past the move of ${unit}`)
      placing.sent(call, chosen)
      const at = keeper.get(unit)
      if (at !== undefined && at !== chosen && tries < 2) {
        placing.refused(call, chosen)
        tries += 1
        call = await placing.elsewhere(call, chosen, at)
        mayStay ||= call.stays === true && bad !== 'stay'
        continue
      }
      if (
        !mayStay &&
        !homing.delete(unit) &&
        !working.has(unit) &&
        works(chosen, unit) >= busy &&
        room(unit)
      )
        violations.push(`crowded ${unit} on ${String(chosen)}`)
      keeps(chosen, unit, true)
      runs(chosen, unit, true)
      waiting.delete(one)
      did.push(`${unit}@${String(chosen)}`)
      return
    }
  }

  const asks = (unit: string): void => {
    if (callsOf(unit) > 1) return
    const one = { unit }
    waiting.add(one)
    void serve(one)
  }

  const comesUp = (slot: number, up: boolean): void => {
    status.set(slot, up ? 'up' : 'cold')
    if (up)
      for (const [unit, at] of keeper) if (at === slot && working.has(unit)) runs(slot, unit, true)
    starting.get(slot)?.came(up)
    starting.delete(slot)
  }

  const reboot = (): void => {
    life += 1
    waiting.clear()
    forStart.clear()
    asked.clear()
    starting.clear()
    for (const slot of SLOTS) status.set(slot, slot === 1 ? 'up' : 'cold')
    placing = make()
    for (const unit of keeper.keys()) homing.add(unit)
    for (const [unit, at] of keeper) if (at === 1 && working.has(unit)) runs(1, unit, true)
  }

  const step = (): void => {
    const roll = next()
    const unit = pick(UNITS)
    const slot = pick(SLOTS)
    const at = keeper.get(unit)
    const rests = at !== undefined && of(at) === 'up' && !working.has(unit) && !asked.has(unit)
    if (roll < 0.3) return asks(unit)
    if (roll < 0.4 && at === undefined && callsOf(unit) === 0 && of(slot) === 'up')
      return keeps(slot, unit, next() < 0.7)
    if (roll < 0.52 && of(slot) === 'starting') return comesUp(slot, next() < 0.9)
    if (roll < 0.66 && at !== undefined && of(at) === 'up' && working.has(unit))
      return runs(at, unit, false)
    if (roll < 0.7 && at !== undefined && of(at) === 'up' && !working.has(unit))
      return runs(at, unit, true)
    if (roll < 0.76 && rests) {
      keeper.delete(unit)
      return placing.released(at, unit)
    }
    if (roll < 0.9 && asked.size > 0) return answers(pick([...asked.values()]))
    if (roll < 0.93 && of(slot) === 'up') {
      status.set(slot, 'down')
      placing.fell(slot)
      for (const [each, at] of keeper) if (at === slot) homing.add(each)
      for (const each of asked.values()) if (each.slot === slot) answers(each)
    } else if (roll < 0.97 && of(slot) === 'down') comesUp(slot, true)
    else if (roll > 0.985) reboot()
  }

  for (let count = 0; count < STEPS; count += 1) {
    step()
    await turn()
  }
  for (let round = 0; round < 60 && waiting.size > 0; round += 1) {
    for (const slot of SLOTS)
      if (of(slot) === 'down' || of(slot) === 'starting') comesUp(slot, true)
    for (const each of asked.values()) answers(each)
    await turn()
  }
  for (const each of waiting) violations.push(`served ${each.unit} never`)
  life += 1
  return { violations, did: did.join(' ') }
}

const seeds = Array.from({ length: 60 }, (_, at) => 7 + at * 13)

async function verdicts(busy: number, bad: Bad) {
  const runs = await Promise.all(seeds.map(seed => run(seed, busy, bad)))
  return {
    violations: runs.flatMap(each => each.violations),
    different: new Set(runs.map(each => each.did)).size,
  }
}

describe('the door under SlotStart', () => {
  it('serves every waiting call, crowds nothing while there is room, starts slots only for sessions that run, and moves only what rests', async () => {
    for (const busy of [1, 2]) {
      const { violations, different } = await verdicts(busy, undefined)
      expect(violations).toEqual([])
      console.info(
        `slot-start: ${String(different)} different histories at a threshold of ${String(busy)}`,
      )
      expect(different).toBeGreaterThanOrEqual(40)
    }
  })

  it.each([
    [
      'a cold home that is not started leaves its calls waiting (Served)',
      'no-start-named',
      /^served /,
    ],
    ['no slot started for load crowds a busy one (NotCrowded)', 'no-spawn', /^crowded /],
    ['a session that is kept counts as one that runs (NoIdleSpawn)', 'count-held', /^idle spawn /],
    ['a session at rest that never moves crowds its slot (NotCrowded)', 'stay', /^crowded /],
    ['a call that does not wait for the move goes past it (OneHolder)', 'no-gate', /^slipped /],
    ['a worker that lets go without looking cuts work off (NothingCut)', 'no-ask', /^cut /],
  ] as const)('negative control: %s', async (_says, bad, violation) => {
    const { violations } = await verdicts(1, bad)
    expect(violations).toContainEqual(expect.stringMatching(violation))
  })
})
