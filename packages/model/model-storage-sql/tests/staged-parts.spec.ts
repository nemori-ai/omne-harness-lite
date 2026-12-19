import { describe, expect, it } from 'vitest'
import { commandTextBytes } from '@omne-harness/sql-contract'
import type { Row } from '../src/documents.ts'
import { splitParts } from '../src/staged-parts.ts'

const content = (seq: number, block: number, part: number, payload: string): Row => ({
  kind: 'append',
  seq,
  block,
  part,
  payload,
})
const skeleton: Row = { kind: 'open', seq: 0, block: 0, part: 0, payload: 'open' }

describe('the content rows of one write', () => {
  const piece = 'x'.repeat(100)
  const size = commandTextBytes(piece)

  it('go with the write while together they are within the budget, the budget included', () => {
    const rows = [skeleton, content(0, 0, 1, piece), content(0, 0, 2, piece)]
    expect(splitParts(rows, size * 2)).toEqual({ carried: rows, batches: [], adopt: [] })
  })

  it('are staged ahead above the budget, in batches of at most the budget, each row whole, in order', () => {
    const rows = [0, 1, 2].map(part => content(0, 0, part + 1, piece))
    const split = splitParts([skeleton, ...rows], size * 2)
    expect(split.carried).toEqual([skeleton])
    expect(split.batches).toEqual([[rows[0], rows[1]], [rows[2]]])
  })

  it('name what the write adopts as one range for each run of parts of one block', () => {
    const rows = [
      content(0, 0, 1, piece),
      content(0, 0, 2, piece),
      content(0, 1, 3, piece),
      content(0, 1, 5, piece),
      content(1, 1, 6, piece),
    ]
    expect(splitParts(rows, size).adopt).toEqual([
      { seq: 0, block: 0, from: 1, to: 2 },
      { seq: 0, block: 1, from: 3, to: 3 },
      { seq: 0, block: 1, from: 5, to: 5 },
      { seq: 1, block: 1, from: 6, to: 6 },
    ])
  })
})
