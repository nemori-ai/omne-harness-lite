import { describe, expect, it } from 'vitest'
import { HeldBlocks } from '../src/cordis/held-blocks.ts'

const rowsRead = (blocks: HeldBlocks): string[] => {
  const rows: string[] = []
  blocks.readNew(row => rows.push(row))
  return rows
}

describe('the blocks a session holds', () => {
  it('are read once each, one that threw again, one that left not at all', () => {
    const blocks = new HeldBlocks().set('a', '1').set('b', '2').set('c', '3')
    blocks.delete('c')
    expect(() =>
      blocks.readNew(row => {
        if (row === 'b') throw new Error('unreadable')
      }),
    ).toThrow('unreadable')
    expect(rowsRead(blocks)).toEqual(['b'])
    blocks.set('a', '1').set('d', '4')
    expect(rowsRead(blocks)).toEqual(['d'])
    blocks.set('e', '5').clear()
    expect([rowsRead(blocks), blocks.loose(), blocks.size]).toEqual([[], [], 0])
  })

  it('that a record names stay without being asked about, until a record goes: then any may leave, and is fetched again', () => {
    const blocks = new HeldBlocks().set('a', '1').set('b', '2')
    const record = {}
    blocks.stays('a')
    blocks.fetched(record, 1)
    expect([blocks.loose(), blocks.fetchedOf(record), blocks.fetchedOf({})]).toEqual([['b'], 1, 0])
    blocks.loosen()
    expect([[...blocks.loose()].sort(), blocks.fetchedOf(record)]).toEqual([['a', 'b'], 0])
  })
})
