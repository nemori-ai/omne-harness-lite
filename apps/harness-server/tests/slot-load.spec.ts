import { describe, expect, it } from 'vitest'
import { SlotLoad } from '../src/slot-load.ts'

describe('how many sessions run on a slot', () => {
  it('counts a run from when its worker says it began until it says it ended', () => {
    const load = new SlotLoad()
    load.ran(1, 'a', true)
    load.ran(1, 'b', true)
    load.ran(2, 'c', true)
    expect([load.of(1), load.of(2), load.of(3)]).toEqual([2, 1, 0])
    load.ran(1, 'a', false)
    expect([load.of(1), load.works(1, 'a'), load.works(1, 'b')]).toEqual([1, false, true])
  })

  it('counts a call sent there before its worker speaks of it, and once with the run it began', () => {
    const load = new SlotLoad()
    load.sent(1, 'a')
    expect([load.of(1), load.works(1, 'a'), load.works(2, 'a')]).toEqual([1, true, false])
    load.ran(1, 'a', true)
    load.sent(1, 'a')
    expect(load.of(1)).toBe(1)
    load.ran(1, 'a', false)
    expect(load.of(1)).toBe(0)
  })

  it('drops a call that its worker refused, and keeps the run that was there without it', () => {
    const load = new SlotLoad()
    load.ran(1, 'a', true)
    load.sent(1, 'a')
    load.sent(1, 'b')
    load.refused(2, 'b')
    expect(load.of(1)).toBe(2)
    load.refused(1, 'b')
    load.refused(1, 'a')
    expect([load.of(1), load.works(1, 'a')]).toEqual([1, true])
  })

  it('forgets a call that began nothing at the second beat of its worker, not at that of another', () => {
    const load = new SlotLoad()
    load.sent(1, 'a')
    load.beat(2, [])
    load.beat(2, [])
    load.beat(1, [])
    expect(load.of(1)).toBe(1)
    load.beat(1, [])
    expect(load.of(1)).toBe(0)
  })

  it('takes the beat as the whole truth of what runs: a word that was lost is put right', () => {
    const load = new SlotLoad()
    load.ran(1, 'ended-unheard', true)
    load.beat(1, ['began-unheard'])
    expect([load.of(1), load.works(1, 'ended-unheard'), load.works(1, 'began-unheard')]).toEqual([
      1,
      false,
      true,
    ])
  })

  it('has nothing on a slot whose worker fell, neither runs nor calls, and leaves the others', () => {
    const load = new SlotLoad()
    load.ran(1, 'a', true)
    load.sent(1, 'b')
    load.sent(2, 'c')
    load.fell(1)
    expect([load.of(1), load.of(2)]).toEqual([0, 1])
  })
})
