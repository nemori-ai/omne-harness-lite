import type { ConnectionState } from '@omne-harness/mcp-contract'
import { describe, expect, it } from 'vitest'
import type { Asked, SlotAccess, SlotReads } from '../../../src/locality/index.ts'
import { inspectOnSlots, worseConnection } from '../../../src/rows/mcp-access/slots.ts'

const ASK = { principal: 'p', tenant: 't', ref: { name: 'shop' } } as unknown as SlotAccess
const view = (connection: ConnectionState) => ({
  ref: { name: 'shop', holding: 'h' },
  connection,
  credential: 'not-required',
  use: { kind: 'usable' },
})

function readsAnswering(table: Readonly<Record<string, Asked<unknown>>>): SlotReads<'inspect'> {
  return {
    slots: () => ['worker-1', 'worker-2', 'worker-3'],
    self: () => 'worker-1',
    ask: async slot => table[slot] ?? { kind: 'unknown', diagnostic: 'no row' },
    withdraw: () => undefined,
  }
}

const answered = (connection: ConnectionState): Asked<unknown> => ({
  kind: 'answered',
  answer: { ok: view(connection) },
})

describe('an endpoint stands as the worst connection any worker keeps to it', () => {
  it('a connection another worker lost shows as lost, though this worker is ready', async () => {
    const reads = readsAnswering({
      'worker-2': answered({ kind: 'lost', reason: 'authorization-required' }),
      'worker-3': answered({ kind: 'none' }),
    })
    const seen = await inspectOnSlots(reads, { ok: view({ kind: 'ready' }) } as never, ASK)
    expect(seen).toEqual({ ok: view({ kind: 'lost', reason: 'authorization-required' }) })
  })

  it('workers that keep no connection leave the answer of this worker as it is', async () => {
    const reads = readsAnswering({
      'worker-2': answered({ kind: 'none' }),
      'worker-3': answered({ kind: 'none' }),
    })
    const here = { ok: view({ kind: 'ready' }) } as never
    expect(await inspectOnSlots(reads, here, ASK)).toEqual(here)
    expect(await inspectOnSlots(undefined, here, ASK)).toEqual(here)
  })

  it('a worker that cannot be asked makes the answer unknown, never better than it is', async () => {
    const reads = readsAnswering({
      'worker-2': answered({ kind: 'none' }),
      'worker-3': { kind: 'unavailable', diagnostic: 'unit_holder_down' },
    })
    expect(await inspectOnSlots(reads, { ok: view({ kind: 'ready' }) } as never, ASK)).toEqual({
      failure: { kind: 'unknown' },
    })
  })

  it('orders connections from none to lost, whichever side each is on', () => {
    const order: ConnectionState[] = [
      { kind: 'none' },
      { kind: 'ready' },
      { kind: 'preparing' },
      { kind: 'degraded', reason: 'list-failed' },
      { kind: 'lost', reason: 'stream-broken' },
    ]
    for (const [i, one] of order.entries())
      for (const [j, other] of order.entries()) {
        const worse = order[Math.max(i, j)]
        expect(worseConnection(one, other)).toEqual(worse)
      }
  })
})
