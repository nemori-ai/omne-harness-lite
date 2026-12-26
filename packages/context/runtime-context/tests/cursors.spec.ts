import type { BlockEntry, ContextBlockKey } from '@omne-harness/runtime-context-contract'
import { describe, expect, it } from 'vitest'
import { createCursors } from '../src/cursors.js'

const blocks = (revision: number): BlockEntry[] => [
  {
    key: 'test.value' as ContextBlockKey,
    revision,
    state: { kind: 'value', value: revision },
    volatility: 'stable',
    evidence: {
      key: 'test.value' as ContextBlockKey,
      revision,
      scope: { ref: 's' },
      generation: null,
    },
  } as BlockEntry,
]
const at = (view: number, epoch = 0, eligibility = 'e1') => ({ view, epoch, eligibility })

function cursors(retention: number) {
  let minted = 0
  return { made: createCursors(retention, () => `cursor-${++minted}`), minted: () => minted }
}

describe('the cursors of a reader', () => {
  it('what is read alike a thousand times has one cursor, and a revision that moved has another', () => {
    const { made, minted } = cursors(4)
    const first = made.cut(at(1), blocks(1))
    for (let n = 0; n < 1000; n += 1) expect(made.cut(at(1), blocks(1))).toEqual(first)
    expect(minted()).toBe(1)
    const moved = made.cut(at(1), blocks(2))
    expect(moved).not.toEqual(first)
    expect(made.at(first, at(1))?.revisions.get('test.value' as ContextBlockKey)).toBe(1)
    expect(made.at(moved, at(1))?.revisions.get('test.value' as ContextBlockKey)).toBe(2)
  })

  it.each([
    ['falls behind the retention', at(6)],
    ['is of an earlier epoch', at(1, 1)],
    ['is of a superseded eligibility', at(1, 0, 'e2')],
  ])('a cursor that %s lapses, and the next cut lets it go', (_, now) => {
    const { made } = cursors(4)
    const cursor = made.cut(at(1), blocks(1))
    expect(made.at(cursor, at(1))).toBeDefined()
    expect(made.at(cursor, now)).toBeUndefined()
    made.cut(now, blocks(9))
    expect(made.at(cursor, at(1))).toBeUndefined()
  })

  it('another view, one block more and one block that moved each have a cursor of their own', () => {
    const { made } = cursors(4)
    const other = { ...blocks(1)[0]!, key: 'test.other' as ContextBlockKey }
    const cuts = [
      made.cut(at(1), blocks(1)),
      made.cut(at(2), blocks(1)),
      made.cut(at(2), [...blocks(1), other]),
      made.cut(at(2), [...blocks(1), { ...other, revision: 2 }]),
    ]
    expect(new Set(cuts.map(cut => cut.cursor)).size).toBe(4)
    made.clear()
    expect(made.at(cuts[3]!, at(2))).toBeUndefined()
  })

  it('a cursor at the retention itself still answers', () => {
    const { made } = cursors(4)
    const cursor = made.cut(at(1), blocks(1))
    made.cut(at(5), blocks(2))
    expect(made.at(cursor, at(5))).toBeDefined()
  })
})
