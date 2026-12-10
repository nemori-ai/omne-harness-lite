import { describe, expect, it } from 'vitest'
import { RouteTable } from '../src/route-table.ts'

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

  it('takes the worker at its word on a report that is not older than what the table has', () => {
    const table = new RouteTable([1, 2])
    const assigned = table.claim('tenant/a/session/1') ?? { slot: 1, epoch: 0 }
    expect(table.confirmed(assigned.slot, 'tenant/a/session/1', assigned.epoch)).toBe(true)
    expect(table.confirmed(2, 'tenant/a/session/1', assigned.epoch - 1)).toBe(false)
    expect(table.of('tenant/a/session/1')).toEqual(assigned)
    expect(table.confirmed(2, 'tenant/a/session/1', assigned.epoch + 1)).toBe(true)
    expect(table.of('tenant/a/session/1')?.slot).toBe(2)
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

  it('takes a report of an equal epoch only from the slot it already has, and a newer one from any slot it knows', () => {
    const table = new RouteTable([1, 2])
    const first = table.claim('a')
    expect(first).toEqual({ slot: 1, epoch: 1 })
    expect(table.confirmed(1, 'a', 1)).toBe(true)
    expect(table.confirmed(2, 'a', 1)).toBe(false)
    expect(table.of('a')).toEqual({ slot: 1, epoch: 1 })
    expect(table.confirmed(3, 'a', 9)).toBe(false)
    expect(table.confirmed(3, 'unknown', 9)).toBe(false)
    expect(table.confirmed(2, 'a', 7)).toBe(true)
    expect(table.of('a')).toEqual({ slot: 2, epoch: 7 })
    expect(table.confirmed(1, 'a', 6)).toBe(false)
    expect(table.claim('b')).toEqual({ slot: 1, epoch: 8 })
    expect(table.confirmed(1, 'b', 3)).toBe(false)
    expect(table.claim('c')?.epoch).toBe(9)
  })

  it('ends the wait of a unit when a worker confirms it or the daemon redirects it', () => {
    const table = new RouteTable([1, 2])
    table.claim('a')
    table.claim('b')
    table.fell(1)
    expect(table.home('a')).toBe(1)
    expect(table.confirmed(2, 'a', 5)).toBe(true)
    expect(table.home('a')).toBeUndefined()
    table.belongs('b', 1)
    expect(table.home('b')).toBe(1)
    expect(table.of('b')).toBeUndefined()
    expect(table.redirect('b', 2)).toEqual({ slot: 2, epoch: 6 })
    expect(table.home('b')).toBeUndefined()
    expect(table.of('b')).toEqual({ slot: 2, epoch: 6 })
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
