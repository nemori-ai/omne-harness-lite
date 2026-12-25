import { describe, expect, it } from 'vitest'
import type { SlotStatus } from '../src/route-table.ts'
import { UnitPlacing, type Chosen, type UnitCall, type Waited } from '../src/unit-placing.ts'

const BUSY = 2
const change = (unit: string): UnitCall => ({ unit, commits: true })
const read = (unit: string): UnitCall => ({ unit, commits: false })

/** Slot 1 keeps `rest` and runs as many others as fill it; the test says what the other slots are. */
function world(
  others: Readonly<Record<number, SlotStatus>> = { 2: 'up' },
  running: Readonly<Record<number, number>> = { 1: BUSY },
) {
  const status = new Map<number, SlotStatus>([[1, 'up']])
  for (const [slot, at] of Object.entries(others)) status.set(Number(slot), at)
  const asked: Array<Readonly<{ slot: number; unit: string }>> = []
  const written: unknown[] = []
  const adopted: unknown[] = []
  const handed: string[] = []
  const started: number[] = []
  const answer = Promise.withResolvers<boolean>()
  const came = Promise.withResolvers<boolean>()
  const placing = new UnitPlacing({
    slots: [...status.keys()],
    status: slot => status.get(slot) ?? 'cold',
    start: slot => {
      started.push(slot)
      return came.promise
    },
    busyAt: BUSY,
    leave: (slot, unit) => {
      asked.push({ slot, unit })
      return answer.promise
    },
    adopt: (slot, unit) => void adopted.push({ slot, unit }),
    write: record => void written.push(record),
    interruptions: {
      handed: unit => void handed.push(unit),
      isolated: () => false,
      pauseOf: () => undefined,
    },
  })
  placing.held(1, 'rest')
  for (const [slot, count] of Object.entries(running))
    for (let at = 0; at < count; at += 1)
      placing.ran(Number(slot), `run-${slot}-${String(at)}`, true)
  return { placing, status, asked, written, adopted, handed, started, answer, came }
}

const waited = (chosen: Chosen): Waited => {
  if (typeof chosen !== 'object') throw new Error(`the call does not wait: ${String(chosen)}`)
  return chosen
}

describe('a call that changes a unit at rest on a full slot', () => {
  it('waits while its worker is asked to let it go, and goes to the slot with room then', async () => {
    const w = world()
    const chosen = waited(w.placing.choose(change('rest')))
    expect(w.asked).toEqual([{ slot: 1, unit: 'rest' }])
    w.answer.resolve(true)
    expect(await chosen.until).toBe(true)
    expect(w.written.at(-1)).toEqual({ kind: 'route', unit: 'rest', slot: 2, epoch: 2 })
    expect(w.handed).toEqual(['rest'])
    expect(w.placing.choose(change('rest'))).toBe(2)
    expect(w.written).toHaveLength(2)
  })

  it('is served where the unit is when its worker keeps it, or does not answer', async () => {
    for (const settle of ['keeps', 'fails'] as const) {
      const w = world()
      const chosen = waited(w.placing.choose(change('rest')))
      if (settle === 'keeps') w.answer.resolve(false)
      else w.answer.reject(new Error('the worker fell'))
      expect([await chosen.until, chosen.elseStays]).toEqual([false, true])
      expect(w.placing.choose({ ...change('rest'), stays: true })).toBe(1)
      expect(w.asked).toHaveLength(1)
    }
  })

  it('waits for a slot that is started for it, and asks for the unit only when that slot is up', async () => {
    const w = world({ 2: 'cold' })
    const chosen = waited(w.placing.choose(change('rest')))
    expect([w.started, w.asked, chosen.elseStays]).toEqual([[2], [], true])
    w.status.set(2, 'up')
    w.came.resolve(true)
    expect(await chosen.until).toBe(true)
    waited(w.placing.choose(change('rest')))
    expect(w.asked).toEqual([{ slot: 1, unit: 'rest' }])
  })

  it('stays, and asks for nothing, where no slot has room or can be started', () => {
    for (const w of [world({ 2: 'up' }, { 1: BUSY, 2: BUSY }), world({ 2: 'down' })]) {
      expect(w.placing.choose(change('rest'))).toBe(1)
      expect([w.asked, w.started]).toEqual([[], []])
    }
  })

  it('leaves the unit free when the slot it was to go to fell meanwhile: it is placed as any other', async () => {
    const w = world({ 2: 'up', 3: 'up' })
    const chosen = waited(w.placing.choose(change('rest')))
    w.status.set(2, 'down')
    w.answer.resolve(true)
    expect(await chosen.until).toBe(true)
    expect(w.placing.choose(change('rest'))).toBe(3)
  })
})

describe('a call that moves nothing', () => {
  it('only reads the unit', () => {
    const w = world()
    expect(w.placing.choose(read('rest'))).toBe(1)
    expect(w.asked).toEqual([])
  })

  it('counts for nothing when it only reads, whether it is sent or refused', () => {
    const w = world({ 2: 'cold' }, { 1: BUSY - 1 })
    w.placing.sent(read('seen'), 1)
    expect(w.placing.choose(change('new'))).toBe(1)
    w.placing.sent(change('new'), 1)
    w.placing.refused(read('new'), 1)
    waited(w.placing.choose(change('other')))
    expect(w.started).toEqual([2])
  })

  it('is of a unit that runs there, or that a call was just sent to', () => {
    const running = world()
    running.placing.ran(1, 'rest', true)
    expect(running.placing.choose(change('rest'))).toBe(1)
    const called = world()
    called.placing.sent(change('rest'), 1)
    expect(called.placing.choose(change('rest'))).toBe(1)
    called.placing.refused(change('rest'), 1)
    waited(called.placing.choose(change('rest')))
  })

  it('is of a unit whose slot is not full: many that are kept and do not run fill nothing', () => {
    const w = world({ 2: 'up' }, { 1: BUSY - 1 })
    for (let at = 0; at < 5; at += 1) w.placing.held(1, `kept-${String(at)}`)
    expect(w.placing.choose(change('rest'))).toBe(1)
    expect(w.asked).toEqual([])
  })
})

describe('a call for a unit that is being moved', () => {
  it('waits for the answer whatever it is, a read too, and nobody is asked twice', async () => {
    const w = world()
    waited(w.placing.choose(change('rest')))
    const second = waited(w.placing.choose(read('rest')))
    const third = waited(w.placing.choose(change('rest')))
    expect(w.asked).toHaveLength(1)
    w.placing.held(1, 'rest')
    w.answer.resolve(true)
    expect(await Promise.all([second.until, third.until])).toEqual([true, true])
    expect(w.placing.choose(read('rest'))).toBe(2)
  })

  it('is served where the unit is when it stays', async () => {
    const w = world()
    waited(w.placing.choose(change('rest')))
    const second = waited(w.placing.choose(read('rest')))
    w.answer.resolve(false)
    expect(await second.until).toBe(true)
    expect(w.placing.choose(read('rest'))).toBe(1)
  })
})

describe('a call whose worker says the unit is kept by another', () => {
  it('follows the unit to a worker that is not full, and asks for nothing', async () => {
    const w = world({ 2: 'up' }, { 1: 1 })
    expect(await w.placing.elsewhere(change('far'), 2, 1)).toEqual(change('far'))
    expect(w.placing.choose(change('far'))).toBe(1)
    expect(w.asked).toEqual([])
  })

  it('stays with the worker it was sent to when the full one lets the unit go', async () => {
    const w = world()
    const goes = w.placing.elsewhere(change('far'), 2, 1)
    w.answer.resolve(true)
    expect(await goes).toEqual(change('far'))
    expect(w.asked).toEqual([{ slot: 1, unit: 'far' }])
    expect(w.placing.choose(change('far'))).toBe(2)
  })

  it('follows the unit when the full worker keeps it, and does not ask again', async () => {
    const w = world()
    const goes = w.placing.elsewhere(change('far'), 2, 1)
    w.answer.resolve(false)
    expect(await goes).toEqual({ ...change('far'), stays: true })
    expect(w.placing.choose(await goes)).toBe(1)
    expect(w.asked).toHaveLength(1)
  })

  it('only follows when it reads', async () => {
    const w = world()
    expect(await w.placing.elsewhere(read('far'), 2, 1)).toEqual(read('far'))
    expect([w.asked, w.placing.choose(read('far'))]).toEqual([[], 1])
  })

  it('waits for an owner that is down, and is placed anew when nobody knows the owner', async () => {
    const down = world({ 2: 'down', 3: 'up' })
    await down.placing.elsewhere(change('far'), 3, 2)
    expect(down.placing.choose(change('far'))).toBe('returning')
    const nobody = world()
    expect(nobody.placing.choose(change('far'))).toBe(2)
    await nobody.placing.elsewhere(change('far'), 2, undefined)
    expect(nobody.placing.slotOf('far')).toBeUndefined()
    await nobody.placing.elsewhere(change('far'), 2, undefined)
    expect(nobody.placing.slotOf('far')).toBeUndefined()
  })
})

describe('a worker that fell', () => {
  it('runs nothing any more, and what it kept waits for it', () => {
    const w = world()
    w.placing.fell(1)
    expect(w.placing.choose(change('new'))).toBe(1)
    expect(w.placing.choose(change('rest'))).toBe(1)
    const unsaid = world()
    unsaid.status.set(1, 'down')
    expect(unsaid.placing.choose(change('rest'))).toBe('returning')
    unsaid.status.set(1, 'up')
    expect(unsaid.placing.choose(change('rest'))).toBe(1)
  })
})

describe('what the workers say of the units they keep', () => {
  it('a unit a worker came to keep is known to be there, and one it already knows is left where it is', () => {
    const w = world()
    expect(w.placing.slotOf('rest')).toBe(1)
    w.placing.held(2, 'rest')
    expect(w.placing.slotOf('rest')).toBe(1)
    expect(w.written).toEqual([{ kind: 'route', unit: 'rest', slot: 1, epoch: 1 }])
  })

  it('a unit handed to a worker for its pending work counts there until the worker speaks of it', () => {
    const w = world({ 2: 'up', 3: 'cold' }, { 1: BUSY, 2: BUSY - 1 })
    w.placing.unheld('pending', undefined)
    w.placing.reassign()
    expect(w.adopted).toEqual([{ slot: 2, unit: 'pending' }])
    waited(w.placing.choose(change('new')))
    expect(w.started).toEqual([3])
  })

  it('a unit with pending work that a worker is known to keep is not handed to another', () => {
    const w = world()
    w.placing.unheld('rest', 2)
    w.placing.reassign()
    expect(w.adopted).toEqual([])
    expect(w.placing.slotOf('rest')).toBe(1)
  })

  it('a unit with pending work whose home did not start yet is handed there once it runs', async () => {
    for (const at of ['cold', 'starting'] as const) {
      const w = world({ 2: at })
      w.placing.unheld('pending', 2)
      w.placing.reassign()
      expect(w.adopted).toEqual([])
      w.status.set(2, 'up')
      w.came.resolve(true)
      if (at === 'starting') w.placing.reassign()
      await expect.poll(() => w.adopted).toEqual([{ slot: 2, unit: 'pending' }])
    }
  })

  it('a unit with pending work whose slot refuses to start is not asked for again', async () => {
    const w = world({ 2: 'cold' }, { 1: BUSY })
    w.placing.unheld('pending', 2)
    w.placing.reassign()
    w.came.resolve(false)
    await new Promise(resolve => setImmediate(resolve))
    expect([w.started, w.adopted]).toEqual([[2], []])
  })

  it('a unit with pending work goes to any worker with room when its home is down or unknown', () => {
    for (const home of [undefined, 3]) {
      const w = world({ 2: 'up', 3: 'down' })
      w.placing.unheld('pending', home)
      w.placing.reassign()
      expect(w.adopted).toEqual([{ slot: 2, unit: 'pending' }])
    }
  })

  it('a unit waits for the worker of another slot that is said to keep it while that one does not run', () => {
    const w = world({ 2: 'cold' })
    w.placing.heldBy('rest', 2)
    expect(w.placing.slotOf('rest')).toBeUndefined()
    expect(w.started).toEqual([2])
    const nobody = world()
    nobody.placing.heldBy('unknown', undefined)
    nobody.placing.reassign()
    expect(nobody.adopted).toEqual([])
  })
})
