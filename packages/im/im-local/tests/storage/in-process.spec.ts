import { DatabaseSync } from 'node:sqlite'
import { imStoreConformance } from '@omne-harness/im/testing'
import { describe, expect, it } from 'vitest'
import migration from '../../src/storage/migration.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'
import { createInProcessStore, portOf } from './in-process.ts'

it.each(imStoreConformance)('the scripts of the storage worker: $name', async ({ run, is }) => {
  expect(await run(createInProcessStore())).toEqual(is)
})

describe('what the storage worker is handed', () => {
  it('is refused when it is no script and no read of the register', () => {
    const port = portOf(new DatabaseSync(':memory:'))
    expect(participant.execute({ script: 'other' }, port)).toMatchObject({ kind: 'failed' })
    expect(participant.execute({ script: 'forgets', command: 1 }, port)).toMatchObject({
      kind: 'failed',
    })
    expect(reader.read({ read: 'other', args: [] }, port)).toMatchObject({ kind: 'failed' })
  })

  it('makes tables that are there to be read', () => {
    const port = portOf(new DatabaseSync(':memory:'))
    migration.up(port)
    expect(migration.verify(port)).toEqual({ kind: 'verified' })
  })
})
