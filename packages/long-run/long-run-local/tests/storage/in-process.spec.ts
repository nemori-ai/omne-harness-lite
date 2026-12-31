import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type { WriteCommand } from '@omne-harness/long-run'
import { bookOf } from '@omne-harness/long-run-contract'
import { longRunStoreConformance } from '@omne-harness/long-run/testing'
import migration from '../../src/storage/migration.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'
import { OPERATIONS_KEPT } from '../../src/storage/schema.ts'
import { createInProcessStore, portOf } from './in-process.ts'

it.each(longRunStoreConformance)(
  'the scripts of the storage worker: $name',
  async ({ run, is }) => {
    expect(await run(createInProcessStore())).toEqual(is)
  },
)

const write = (expected: number, id: string): WriteCommand => ({
  line: 'line',
  expected,
  head: bookOf({ line: 'line', by: 'agent', at: '2026-12-31T08:00:00Z', through: '0' }).head,
  asks: [],
  items: [],
  due: null,
  operation: { id, answer: { id } },
})

describe('what the storage worker is handed', () => {
  it('is refused when it is no script and no read of the books', () => {
    const port = portOf(new DatabaseSync(':memory:'))
    expect(participant.execute({ script: 'other' }, port)).toMatchObject({ kind: 'failed' })
    expect(reader.read({ read: 'other', args: [] }, port)).toMatchObject({ kind: 'failed' })
  })

  it('makes tables that are there to be read', () => {
    const port = portOf(new DatabaseSync(':memory:'))
    migration.up(port)
    expect(migration.verify(port)).toEqual({ kind: 'verified' })
  })

  it('keeps as many of the latest operations as may still come again, and no more', async () => {
    const store = createInProcessStore()
    for (let no = 0; no <= OPERATIONS_KEPT; no += 1)
      await store.write('t', write(no, `op-${String(no)}`))
    const answerOf = async (id: string) => {
      const read = await store.load('t', 'line', id)
      return read.kind === 'read' ? read.value.answer : read
    }
    expect([await answerOf('op-0'), await answerOf('op-1')]).toEqual([null, { id: 'op-1' }])
  })
})
