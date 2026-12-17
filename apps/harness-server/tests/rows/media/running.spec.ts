import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/locality/index.ts'
import { stateElsewhere } from '../../../src/rows/media/running.ts'

type Told =
  | Readonly<{ kind: 'running' }>
  | Readonly<{ kind: 'failed'; reason: 'engine-unavailable' }>
  | Readonly<{ kind: 'clear' }>
type Said = Asked<Told>
const SLOTS = ['worker-1', 'worker-2', 'worker-3']

function asking(table: Readonly<Record<string, Said>>) {
  const asked: string[] = []
  const ask = async (slot: string): Promise<Said> => {
    asked.push(slot)
    return table[slot] ?? { kind: 'answered', answer: { kind: 'clear' } }
  }
  return { ask, asked }
}

describe('a medium another worker converts reads as running or keeps its failure', () => {
  it('running when some other worker converts it, and this worker is not asked', async () => {
    const { ask, asked } = asking({
      'worker-3': { kind: 'answered', answer: { kind: 'running' } },
    })
    expect(await stateElsewhere(SLOTS, 'worker-1', ask)).toEqual({ kind: 'running' })
    expect(asked).toEqual(['worker-2', 'worker-3'])
  })

  it('none only when every other worker says so', async () => {
    const { ask } = asking({})
    expect(await stateElsewhere(SLOTS, 'worker-1', ask)).toEqual({ kind: 'none' })
  })

  it('failed with its reason when another worker keeps one and none is running', async () => {
    const { ask } = asking({
      'worker-2': { kind: 'answered', answer: { kind: 'failed', reason: 'engine-unavailable' } },
    })
    expect(await stateElsewhere(SLOTS, 'worker-1', ask)).toEqual({
      kind: 'failed',
      reason: 'engine-unavailable',
    })
  })

  it('a worker that cannot be asked makes it unknown, never "not running"', async () => {
    for (const silent of [
      { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
    ] as const) {
      const { ask } = asking({ 'worker-2': silent })
      expect(await stateElsewhere(SLOTS, 'worker-1', ask)).toBe('unknown')
    }
  })

  it('a worker that says running wins over one that cannot be asked', async () => {
    const { ask } = asking({
      'worker-2': { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      'worker-3': { kind: 'answered', answer: { kind: 'running' } },
    })
    expect(await stateElsewhere(SLOTS, 'worker-1', ask)).toEqual({ kind: 'running' })
  })
})
