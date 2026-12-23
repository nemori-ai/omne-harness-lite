import { describe, expect, it } from 'vitest'
import { RouteTable, type Slots, type SlotStatus } from '../src/route-table.ts'

describe('the units the daemon remembers', () => {
  it('keeps a unit on the slot it was first sent to, and spreads new ones evenly', () => {
    const table = new RouteTable([1, 2])
    expect(table.claim('tenant/a/session/1')).toEqual({ slot: 1, epoch: 1 })
    expect(table.claim('tenant/a/session/1')).toEqual({ slot: 1, epoch: 1 })
    for (let n = 2; n <= 8; n += 1) table.claim(`tenant/a/session/${String(n)}`)
    expect([table.unitsOf(1), table.unitsOf(2)]).toEqual([4, 4])
    expect(table.of('tenant/a/session/1')).toEqual({ slot: 1, epoch: 1 })
  })

  it('forgets the units of a slot whose worker ended, so they are claimed again with a new epoch', () => {
    const table = new RouteTable([1, 2])
    const first = table.claim('tenant/a/session/1')
    table.claim('tenant/a/session/2')
    table.fell(first?.slot ?? 0)
    expect(table.of('tenant/a/session/1')).toBeUndefined()
    const again = table.claim('tenant/a/session/1')
    expect(again?.epoch).toBeGreaterThan(first?.epoch ?? 0)
  })

  it('sends a unit whose worker ended back to its own slot, and nowhere else while that slot is down', () => {
    const table = new RouteTable([1, 2])
    const first = table.claim('tenant/a/session/1')
    const home = first?.slot ?? 0
    const other = home === 1 ? 2 : 1
    table.fell(home)
    expect(table.home('tenant/a/session/1')).toBe(home)
    expect(table.claim('tenant/a/session/1', slot => slot === other)).toBeUndefined()
    expect(table.of('tenant/a/session/1')).toBeUndefined()
    const back = table.claim('tenant/a/session/1')
    expect(back?.slot).toBe(home)
    expect(table.home('tenant/a/session/1')).toBeUndefined()
  })

  it('waits for the slot a worker named as the owner when that slot is down', () => {
    const table = new RouteTable([1, 2])
    table.claim('tenant/a/session/1', slot => slot === 1)
    table.belongs('tenant/a/session/1', 2)
    expect(table.of('tenant/a/session/1')).toBeUndefined()
    expect(table.home('tenant/a/session/1')).toBe(2)
    expect(table.claim('tenant/a/session/1', slot => slot === 1)).toBeUndefined()
    expect(table.claim('tenant/a/session/1')?.slot).toBe(2)
    table.belongs('tenant/a/session/1', 9)
    expect(table.of('tenant/a/session/1')?.slot).toBe(2)
  })

  it('lets the word of a worker end the wait: a unit a worker says it holds has no slot to wait for', () => {
    const table = new RouteTable([1, 2])
    const first = table.claim('tenant/a/session/1')
    const home = first?.slot ?? 0
    const other = home === 1 ? 2 : 1
    table.fell(home)
    expect(table.redirect('tenant/a/session/1', other)?.slot).toBe(other)
    expect(table.home('tenant/a/session/1')).toBeUndefined()
  })

  it('forgets a unit a worker refused at the epoch it was given, and ignores a late refusal', () => {
    const table = new RouteTable([1, 2])
    const assigned = table.claim('tenant/a/session/1') ?? { slot: 1, epoch: 0 }
    table.refused('tenant/a/session/1', assigned.epoch - 1)
    expect(table.of('tenant/a/session/1')).toEqual(assigned)
    table.refused('tenant/a/session/1', assigned.epoch)
    expect(table.of('tenant/a/session/1')).toBeUndefined()
  })

  it('claims nothing when the assembly has no worker', () => {
    expect(new RouteTable([]).claim('tenant/a/session/1')).toBeUndefined()
  })

  it('knows its slots in order, whatever order they were given in, and takes the lowest of equals first', () => {
    const table = new RouteTable([10, 2, 1])
    expect(table.slots()).toEqual([1, 2, 10])
    expect(['a', 'b', 'c', 'd'].map(unit => table.claim(unit)?.slot)).toEqual([1, 2, 10, 1])
  })

  it('lists the units on a slot, and only those', () => {
    const table = new RouteTable([1, 2])
    for (const unit of ['a', 'b', 'c']) table.claim(unit)
    expect(table.unitsOn(1)).toEqual(['a', 'c'])
    expect(table.unitsOn(2)).toEqual(['b'])
    expect(table.unitsOn(3)).toEqual([])
    table.fell(1)
    expect(table.unitsOn(1)).toEqual([])
    expect(table.unitsOn(2)).toEqual(['b'])
    expect(table.home('b')).toBeUndefined()
  })

  it('claims a new unit only among the workers that run', () => {
    const table = new RouteTable([1, 2, 3])
    const up = (slot: number): boolean => slot !== 1
    expect(['a', 'b', 'c'].map(unit => table.claim(unit, up)?.slot)).toEqual([2, 3, 2])
  })

  it('ends the wait of a unit when the daemon redirects it', () => {
    const table = new RouteTable([1, 2])
    table.claim('a')
    table.claim('b')
    table.fell(1)
    expect(table.home('a')).toBe(1)
    expect(table.redirect('a', 2)).toEqual({ slot: 2, epoch: 3 })
    expect(table.home('a')).toBeUndefined()
    table.belongs('b', 1)
    expect(table.home('b')).toBe(1)
    expect(table.of('b')).toBeUndefined()
    expect(table.redirect('b', 2)).toEqual({ slot: 2, epoch: 4 })
    expect(table.home('b')).toBeUndefined()
    expect(table.of('b')).toEqual({ slot: 2, epoch: 4 })
  })

  it('moves nothing to a slot it does not know, and forgets a unit only at the epoch it was refused at', () => {
    const table = new RouteTable([1, 2])
    table.claim('a')
    expect(table.redirect('a', 3)).toBeUndefined()
    table.belongs('a', 3)
    expect(table.of('a')).toEqual({ slot: 1, epoch: 1 })
    table.refused('a', 2)
    table.refused('unknown', 1)
    expect(table.of('a')).toEqual({ slot: 1, epoch: 1 })
    table.refused('a', 1)
    expect(table.of('a')).toBeUndefined()
  })
})

describe('where there is room for a unit to work', () => {
  const slots = (
    status: Readonly<Record<number, SlotStatus>>,
    load: Readonly<Record<number, number>> = {},
  ): Slots => ({
    status: slot => status[slot] ?? 'cold',
    load: slot => load[slot] ?? 0,
    busyAt: 2,
  })

  it('is on the running slot that works least; of equals, on the one that keeps fewer units, then the lowest', () => {
    const table = new RouteTable([1, 2, 3])
    const up = { 1: 'up', 2: 'up', 3: 'up' } as const
    expect(table.room('x', slots(up, { 1: 1, 2: 0, 3: 1 }))).toEqual({ kind: 'roomy', slot: 2 })
    expect(table.room('x', slots(up))).toEqual({ kind: 'roomy', slot: 1 })
    table.claim('kept', slot => slot === 1)
    expect(table.room('x', slots(up))).toEqual({ kind: 'roomy', slot: 2 })
  })

  it('is on a slot to be started only when every running one is full', () => {
    const table = new RouteTable([1, 2])
    expect(table.room('x', slots({ 1: 'up' }, { 1: 1 }))).toEqual({ kind: 'roomy', slot: 1 })
    expect(table.room('x', slots({ 1: 'up' }, { 1: 2 }))).toEqual({ kind: 'start', slot: 2 })
  })

  it('is on a slot that is starting for as many calls as fill it, and then on one more', () => {
    const table = new RouteTable([1, 2, 3])
    const full = slots({ 1: 'up', 2: 'starting' }, { 1: 2 })
    expect(table.room('a', full)).toEqual({ kind: 'coming', slot: 2 })
    expect(table.room('a', full)).toEqual({ kind: 'coming', slot: 2 })
    expect(table.room('b', full)).toEqual({ kind: 'coming', slot: 2 })
    expect(table.room('c', full)).toEqual({ kind: 'start', slot: 3 })
  })

  it('is on each starting slot for itself: what waits for one does not fill the other', () => {
    const table = new RouteTable([1, 2, 3])
    const two = slots({ 1: 'up', 2: 'starting', 3: 'down' }, { 1: 2 })
    table.room('a', two)
    table.room('b', two)
    const other = slots({ 1: 'up', 2: 'starting', 3: 'starting' }, { 1: 2 })
    expect(table.room('c', other)).toEqual({ kind: 'coming', slot: 3 })
    expect(table.room('d', other)).toEqual({ kind: 'coming', slot: 3 })
    expect(table.room('e', other)).toBeUndefined()
  })

  it('is waited for while a slot is starting, though as many wait for it as fill it', () => {
    const table = new RouteTable([1, 2, 3])
    const full = slots({ 1: 'up', 2: 'starting', 3: 'down' }, { 1: 2 })
    table.room('a', full)
    table.room('b', full)
    expect(table.place('c', full)).toEqual({ kind: 'wait' })
  })

  it('is never on a slot that is down, however little it works', () => {
    const table = new RouteTable([1, 2])
    expect(table.place('x', slots({ 1: 'down', 2: 'up' }, { 2: 2 }))).toEqual({
      kind: 'sent',
      assignment: { slot: 2, epoch: 1 },
    })
  })

  it('is nowhere when every slot runs and is full, or is down: a unit that is kept stays', () => {
    const table = new RouteTable([1, 2])
    expect(table.room('x', slots({ 1: 'up', 2: 'up' }, { 1: 2, 2: 2 }))).toBeUndefined()
    expect(table.room('x', slots({ 1: 'up', 2: 'down' }, { 1: 2 }))).toBeUndefined()
    expect(table.place('x', slots({ 1: 'up', 2: 'up' }, { 1: 3, 2: 2 }))).toEqual({
      kind: 'sent',
      assignment: { slot: 2, epoch: 1 },
    })
  })
})
