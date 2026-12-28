import { describe, expect, it } from 'vitest'
import { ContentRefs, keepNamed } from '../src/cordis/content-refs.ts'
import { HeldBlocks } from '../src/cordis/held-blocks.ts'
import { blobRowDigest } from '../src/cordis/journal-batch.ts'
import {
  emptyExecutionView,
  emptySessionView,
  type ExecutionView,
  type SessionJournalView,
} from '../src/journal/index.ts'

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

const [LOOPED, OPEN, UNNAMED, OTHER] = ['a', 'b', 'c', 'd'].map(each => each.repeat(64)) as [
  string,
  string,
  string,
  string,
]
const ref = (digest: string) => Object.freeze({ digest, size: 1 })

function running(id: string, looped: string, open: string | null): ExecutionView {
  const view = emptyExecutionView(id as ExecutionView['execution'])
  const item = {
    index: 0,
    entry: Object.freeze({}),
    values: ref(looped),
    pub: 1,
    ord: 1,
    revision: 1,
  }
  return {
    ...view,
    loop: Object.freeze([Object.freeze(item)]) as unknown as ExecutionView['loop'],
    settlements: (open === null
      ? []
      : [{ op: 'op', record: ref(open), pub: 1 }]) as unknown as ExecutionView['settlements'],
  }
}

const viewOf = (...executions: readonly ExecutionView[]): SessionJournalView => ({
  ...emptySessionView(),
  executions: new Map(executions.map(each => [each.execution, each])),
})

describe('before a rebuild', () => {
  it('the blocks nothing open names leave, those a loop record names stay until it goes', () => {
    const [refs, blobs] = [new ContentRefs(), new HeldBlocks()]
    const parsed = new Map<string, unknown>()
    for (const digest of [LOOPED, OPEN, UNNAMED, OTHER]) {
      blobs.set(blobRowDigest(digest), '{}')
      parsed.set(digest, {})
    }
    const held = () => [LOOPED, OPEN, UNNAMED, OTHER].filter(each => blobs.has(blobRowDigest(each)))
    const [first, second] = [running('one', LOOPED, OPEN), running('two', OTHER, null)]
    keepNamed(refs, viewOf(first, second), { blobs, parsed })
    expect([held(), [...parsed.keys()]]).toEqual([
      [LOOPED, OPEN, OTHER],
      [LOOPED, OPEN, OTHER],
    ])
    expect(blobs.loose()).toEqual([blobRowDigest(OPEN)])
    expect([LOOPED, OPEN, OTHER, UNNAMED].map(each => refs.has(each))).toEqual([
      true,
      true,
      true,
      false,
    ])
    keepNamed(refs, viewOf({ ...first, settlements: [] }, second), { blobs, parsed })
    expect(held()).toEqual([LOOPED, OTHER])
    keepNamed(refs, viewOf(second), { blobs, parsed })
    expect([held(), [...parsed.keys()]]).toEqual([[OTHER], [OTHER]])
  })
})
