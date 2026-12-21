import { describe, expect, it } from 'vitest'
import { swapsAfter } from '../src/daemon.ts'

describe('the swaps a slot that starts later takes', () => {
  it('keeps the last swap of each row, in the order they were done, however often a row is swapped', () => {
    let swaps: unknown[] = []
    for (let at = 0; at < 100; at += 1) {
      swaps = swapsAfter(swaps, { op: 'swap', row: 'a', directory: `/v/a-${String(at)}` })
      swaps = swapsAfter(swaps, { op: 'swap', row: 'b', directory: `/v/b-${String(at)}` })
    }
    expect(swaps).toEqual([
      { op: 'swap', row: 'a', directory: '/v/a-99' },
      { op: 'swap', row: 'b', directory: '/v/b-99' },
    ])
    expect(swapsAfter(swaps, { op: 'swap', row: 'a', directory: '/v/a-100' })).toEqual([
      { op: 'swap', row: 'b', directory: '/v/b-99' },
      { op: 'swap', row: 'a', directory: '/v/a-100' },
    ])
  })
})
