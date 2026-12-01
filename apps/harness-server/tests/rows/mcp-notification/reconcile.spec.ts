import type { SubscriptionState } from '@omne-harness/mcp-contract'
import { describe, expect, it } from 'vitest'
import {
  down,
  stepOf,
  type Cause,
  type Step,
} from '../../../src/rows/mcp-notification/reconcile.ts'

const CAUSES: readonly Cause[] = ['start', 'endpoint', 'demand', 'quiet']
const STATES: readonly (SubscriptionState | null)[] = [null, 'receiving', 'waiting', 'terminated']

/** The table as the slice wrote it, cell by cell: wanted, mine, state, then one step for each cause in the order above. */
const TABLE: readonly (readonly [boolean, boolean, SubscriptionState | null, ...Step[]])[] = [
  [true, false, null, 'subscribe', 'subscribe', 'subscribe', 'subscribe'],
  [true, false, 'receiving', 'subscribe', 'subscribe', 'subscribe', 'subscribe'],
  [true, false, 'waiting', 'subscribe', 'subscribe', 'subscribe', 'subscribe'],
  [true, false, 'terminated', 'subscribe', 'subscribe', 'subscribe', 'subscribe'],
  [true, true, null, 'subscribe', 'subscribe', 'subscribe', 'subscribe'],
  [true, true, 'receiving', 'keep', 'keep', 'keep', 'keep'],
  [true, true, 'waiting', 'keep', 'keep', 'keep', 'keep'],
  [true, true, 'terminated', 'resubscribe', 'resubscribe', 'resubscribe', 'keep'],
  [false, true, null, 'unsubscribe', 'unsubscribe', 'unsubscribe', 'unsubscribe'],
  [false, true, 'receiving', 'unsubscribe', 'unsubscribe', 'unsubscribe', 'unsubscribe'],
  [false, true, 'waiting', 'unsubscribe', 'unsubscribe', 'unsubscribe', 'unsubscribe'],
  [false, true, 'terminated', 'unsubscribe', 'unsubscribe', 'unsubscribe', 'unsubscribe'],
  [false, false, null, 'unsubscribe', 'keep', 'keep', 'keep'],
  [false, false, 'receiving', 'unsubscribe', 'keep', 'keep', 'keep'],
  [false, false, 'waiting', 'unsubscribe', 'keep', 'keep', 'keep'],
  [false, false, 'terminated', 'unsubscribe', 'keep', 'keep', 'keep'],
]

describe('what the adapter does about one kind of event', () => {
  it('has one step in every cell of wanted, mine, state and cause', () => {
    const cells = TABLE.flatMap(([wanted, mine, state, ...steps]) =>
      CAUSES.map((cause, at) => [wanted, mine, state, cause, steps[at]] as const),
    )
    expect(cells).toHaveLength(2 * 2 * STATES.length * CAUSES.length)
    expect(
      cells.map(([wanted, mine, state, cause]) => stepOf({ wanted, mine, state }, cause)),
    ).toEqual(cells.map(cell => cell[4]))
  })

  it('counts a kind as down while somebody asks for it and it is not being received as the adapter’s own', () => {
    const cells = [true, false].flatMap(wanted =>
      [true, false].flatMap(mine => STATES.map(state => ({ wanted, mine, state }))),
    )
    expect(cells.filter(down)).toEqual([
      { wanted: true, mine: true, state: null },
      { wanted: true, mine: true, state: 'waiting' },
      { wanted: true, mine: true, state: 'terminated' },
      { wanted: true, mine: false, state: null },
      { wanted: true, mine: false, state: 'receiving' },
      { wanted: true, mine: false, state: 'waiting' },
      { wanted: true, mine: false, state: 'terminated' },
    ])
  })
})
