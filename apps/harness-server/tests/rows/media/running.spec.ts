import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/locality/index.ts'
import { runningElsewhere } from '../../../src/rows/media/running.ts'

type Said = Asked<{ running: boolean }>
const SLOTS = ['worker-1', 'worker-2', 'worker-3']

function asking(table: Readonly<Record<string, Said>>) {
  const asked: string[] = []
  const ask = async (slot: string): Promise<Said> => {
    asked.push(slot)
    return table[slot] ?? { kind: 'answered', answer: { running: false } }
  }
  return { ask, asked }
}

describe('a medium another worker converts reads as running', () => {
  it('running when some other worker converts it, and this worker is not asked', async () => {
    const { ask, asked } = asking({ 'worker-3': { kind: 'answered', answer: { running: true } } })
    expect(await runningElsewhere(SLOTS, 'worker-1', ask)).toBe(true)
    expect(asked).toEqual(['worker-2', 'worker-3'])
  })

  it('not running only when every other worker says so', async () => {
    const { ask } = asking({})
    expect(await runningElsewhere(SLOTS, 'worker-1', ask)).toBe(false)
  })

  it('a worker that cannot be asked makes it unknown, never "not running"', async () => {
    for (const silent of [
      { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
    ] as const) {
      const { ask } = asking({ 'worker-2': silent })
      expect(await runningElsewhere(SLOTS, 'worker-1', ask)).toBe('unknown')
    }
  })

  it('a worker that says running wins over one that cannot be asked', async () => {
    const { ask } = asking({
      'worker-2': { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      'worker-3': { kind: 'answered', answer: { running: true } },
    })
    expect(await runningElsewhere(SLOTS, 'worker-1', ask)).toBe(true)
  })
})
