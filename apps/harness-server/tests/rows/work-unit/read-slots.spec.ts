import {
  UNIT_HOLDER_UNREACHABLE,
  type AskAnswer,
  type UnitPeers,
} from '@omne-harness/sqlite-provider'
import { describe, expect, it } from 'vitest'
import { readSlots } from '../../../src/rows/work-unit/read-slots.ts'

const unreachable: AskAnswer = { kind: 'unknown', diagnostic: UNIT_HOLDER_UNREACHABLE }

function peersOf(up: readonly string[]): UnitPeers & { asked: string[] } {
  const asked: string[] = []
  return {
    self: 'worker-1',
    asked,
    answer: () => () => undefined,
    holderOf: async () => null,
    ask: async (owner, topic) => {
      asked.push(`${owner} ${topic}`)
      return up.includes(owner) ? { kind: 'answered', answer: null } : unreachable
    },
  }
}

describe('the slots a read across slots asks', () => {
  it('are this one, the ones that answer and the ones that left units in the ledger; one that never ran is not asked', async () => {
    const peers = peersOf(['worker-2'])
    const left = async (owner: string) => (owner === 'worker-4' ? ['unit/slot/local-4'] : [])
    const read = readSlots(peers, 5, left, () => undefined)
    expect(read.slots()).toEqual(['worker-1'])
    await read.learn()
    expect(read.slots()).toEqual(['worker-1', 'worker-2', 'worker-4'])
  })

  it('asks an owner whose units it cannot read in the ledger: not knowing is no proof it has nothing', async () => {
    const read = readSlots(
      peersOf([]),
      2,
      () => Promise.reject(new Error('gone')),
      () => undefined,
    )
    await read.learn()
    expect(read.slots()).toEqual(['worker-1', 'worker-2'])
  })

  it('tells the daemon of an owner it could not reach when it asks it', async () => {
    const wanted: string[][] = []
    const read = readSlots(
      peersOf([]),
      3,
      async () => [],
      owners => wanted.push([...owners]),
    )
    expect(await read.peers.ask('worker-3', 'tool.standing', null)).toEqual(unreachable)
    expect(await read.peers.ask('worker-1', 'tool.standing', null)).toEqual(unreachable)
    expect(wanted).toEqual([['worker-3'], ['worker-1']])
  })
})
