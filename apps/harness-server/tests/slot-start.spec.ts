// The door's placement of units read as SlotStart (docs/architecture/verification/slot-start): random asks, starts,
// falls, finishes and daemon restarts against the real RouteTable. Three bad rules turn it red.
import { describe, expect, it } from 'vitest'
import { RouteTable, type Placement, type SlotStatus } from '../src/route-table.ts'

const SLOTS = [1, 2, 3]
const UNITS = ['u1', 'u2', 'u3', 'u4']

type Bad = 'no-start-named' | 'no-spawn' | 'keep-home' | undefined

function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return state / 2 ** 32
  }
}

/** One daemon and its door, driven by a seed; `bad` drops one rule of the door or of the worker. */
function run(seed: number, busy: number, bad: Bad): string[] {
  const next = random(seed)
  const pick = <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)] as T
  const status = new Map<number, SlotStatus>(SLOTS.map(slot => [slot, slot === 1 ? 'up' : 'cold']))
  let table = new RouteTable(SLOTS)
  const working = new Set<string>()
  const waiting = new Set<string>()
  const violations: string[] = []
  const of = (slot: number): SlotStatus => status.get(slot) ?? 'cold'
  const atWork = (unit: string): boolean => {
    const at = table.of(unit)
    return working.has(unit) && at !== undefined && of(at.slot) === 'up'
  }

  const place = (unit: string): void => {
    const homed = table.home(unit) !== undefined
    const free = !homed && table.of(unit) === undefined
    const before = new Map(SLOTS.map(slot => [slot, table.unitsOf(slot)]))
    let placed: Placement = table.place(unit, of, busy)
    if (bad === 'no-start-named' && homed && placed.kind === 'start') placed = { kind: 'wait' }
    if (bad === 'no-spawn' && free && placed.kind === 'start') {
      const least = table.claim(unit, slot => of(slot) === 'up')
      placed = least === undefined ? { kind: 'none' } : { kind: 'sent', assignment: least }
    }
    if (placed.kind === 'start') {
      if (free && SLOTS.some(slot => of(slot) === 'up' && (before.get(slot) ?? 0) < busy))
        violations.push(`idle spawn for ${unit}`)
      status.set(placed.slot, 'starting')
    }
    if (placed.kind !== 'sent') return
    const slot = placed.assignment.slot
    const coming = SLOTS.some(each => of(each) === 'cold' || of(each) === 'starting')
    if (free && (before.get(slot) ?? 0) >= busy && coming)
      violations.push(`crowded ${unit} on ${String(slot)}`)
    waiting.delete(unit)
    working.add(unit)
  }

  for (let step = 0; step < 60; step += 1) {
    const roll = next()
    const unit = pick(UNITS)
    const slot = pick(SLOTS)
    if (roll < 0.35 && !atWork(unit)) waiting.add(unit)
    else if (roll < 0.5 && of(slot) === 'starting') status.set(slot, 'up')
    else if (roll < 0.58 && of(slot) === 'up') {
      status.set(slot, 'down')
      table.fell(slot)
    } else if (roll < 0.66 && of(slot) === 'down') status.set(slot, 'starting')
    else if (roll < 0.85 && atWork(unit) && !waiting.has(unit)) {
      working.delete(unit)
      if (bad !== 'keep-home') table.released(table.of(unit)?.slot ?? 0, unit)
    } else if (roll < 0.9) {
      const homes = UNITS.flatMap(each => {
        const home = table.of(each)?.slot ?? table.home(each)
        return home === undefined ? [] : [[each, home] as const]
      })
      table = new RouteTable(SLOTS)
      for (const each of SLOTS) status.set(each, each === 1 ? 'up' : 'cold')
      for (const [each, home] of homes) table.belongs(each, home)
    }
    for (const each of Array.from(waiting)) place(each)
    for (const each of UNITS) {
      const assigned = table.of(each)
      if (assigned !== undefined && !working.has(each)) violations.push(`home without work ${each}`)
    }
  }
  for (let round = 0; round < 12 && waiting.size > 0; round += 1) {
    for (const slot of SLOTS) if (of(slot) !== 'cold') status.set(slot, 'up')
    for (const each of Array.from(waiting)) place(each)
  }
  for (const each of waiting) violations.push(`served ${each} waiting`)
  return violations
}

const seeds = Array.from({ length: 40 }, (_, at) => 7 + at * 13)
const verdicts = (busy: number, bad: Bad): string[] => seeds.flatMap(seed => run(seed, busy, bad))

describe('the door under SlotStart', () => {
  it('serves every waiting call, crowds no free unit while a slot can come, and starts slots only for units at work', () => {
    expect(verdicts(1, undefined)).toEqual([])
    expect(verdicts(2, undefined)).toEqual([])
  })

  it('negative control: a cold home that is not started leaves its calls waiting (Served)', () => {
    expect(verdicts(1, 'no-start-named')).toContainEqual(expect.stringMatching(/^served /))
  })

  it('negative control: no slot started for load crowds a busy slot (NotCrowded)', () => {
    expect(verdicts(1, 'no-spawn')).toContainEqual(expect.stringMatching(/^crowded /))
  })

  it('negative control: a unit kept at home after its work ended counts as load (HomedHasWork, NoIdleSpawn)', () => {
    const found = verdicts(1, 'keep-home')
    expect(found).toContainEqual(expect.stringMatching(/^home without work /))
  })
})
