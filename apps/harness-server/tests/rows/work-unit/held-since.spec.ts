import type { HoldAnswer } from '@omne-harness/sql-contract'
import { expect, it } from 'vitest'
import { tenantHolds } from '../../../src/rows/work-unit/held-since.ts'

const opened = (epoch: number): HoldAnswer => ({ kind: 'opened', epoch })
const elsewhere: HoldAnswer = { kind: 'held', epoch: 2, owner: 'worker-2' }

it('counts from when a tenant was first seen to be held here, and again after it was not', () => {
  const clock = { now: 10 }
  const holds = tenantHolds(() => clock.now)
  expect(holds.since('a')).toBeUndefined()
  holds.saw('a', opened(1))
  clock.now = 20
  holds.saw('a', opened(1))
  holds.saw('b', opened(4))
  holds.saw('a', { kind: 'unavailable', diagnostic: 'the ledger is away' })
  expect([holds.since('a'), holds.since('b')]).toEqual([10, 20])
  holds.saw('a', elsewhere)
  expect([holds.since('a'), holds.since('b')]).toEqual([undefined, 20])
  clock.now = 30
  holds.saw('a', opened(3))
  expect(holds.since('a')).toBe(30)
})

it('counts anew at another epoch, though nobody saw it held elsewhere in between', () => {
  const clock = { now: 10 }
  const holds = tenantHolds(() => clock.now)
  holds.saw('a', opened(1))
  clock.now = 20
  holds.saw('a', opened(3))
  expect(holds.since('a')).toBe(20)
})
