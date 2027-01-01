import { DatabaseSync } from 'node:sqlite'
import { imStoreConformance } from '@omne-harness/im/testing'
import { describe, expect, it } from 'vitest'
import { imSqlMaterials } from '../../src/index.ts'
import briefs from '../../src/storage/migration-briefs.ts'
import cards from '../../src/storage/migration-cards.ts'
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
    for (const each of [migration, cards, briefs]) {
      each.up(port)
      expect(each.verify(port)).toEqual({ kind: 'verified' })
    }
  })

  // A database keeps the digest of each migration it went through, and does not open where one is another: what changed is a new migration.
  it('went through migrations that are never written again', () => {
    const { migrations } = imSqlMaterials()
    expect(migrations.map(({ id }) => id)).toEqual(['im-1', 'im-2-cards', 'im-3-briefs'])
    expect(migrations.slice(0, 2).map(({ id, checksum }) => [id, checksum])).toEqual([
      ['im-1', '2086da284a70c9096e0d01920064cc2f6d1c890b6b3e485cb2d0ba223c50dc43'],
      ['im-2-cards', '0960d30650308b4768b652bdeccc13c9bd9f82dc21fb28a36484d00865abf7a6'],
    ])
  })
})
