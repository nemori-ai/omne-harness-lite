import { DatabaseSync } from 'node:sqlite'
import { imStoreConformance } from '@omne-harness/im/testing'
import { describe, expect, it } from 'vitest'
import { imSqlMaterials } from '../../src/index.ts'
import briefs from '../../src/storage/migration-briefs.ts'
import cards from '../../src/storage/migration-cards.ts'
import jobs from '../../src/storage/migration-jobs.ts'
import migration from '../../src/storage/migration.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'
import { createInProcessStore, portOf } from './in-process.ts'

it('a brief written before anything could be opened in it opens nothing', async () => {
  const store = createInProcessStore()
  const before = { id: 'b', account: 'a', whom: { group: 'g' }, name: 'g', says: 'x', shows: null }
  await store.write('t', {
    brief: { ...before, at: '2027-01-01T00:00:00.000Z', version: 0 } as never,
  })
  expect(await store.brief('t', 'b')).toMatchObject({ value: { says: 'x', looks: [] } })
  expect(await store.briefs('t')).toMatchObject({ value: [{ looks: [] }] })
})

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
    for (const each of [migration, cards, briefs, jobs]) {
      each.up(port)
      expect(each.verify(port)).toEqual({ kind: 'verified' })
    }
  })

  // A database keeps the digest of each migration it went through, and does not open where one is another: what changed is a new migration.
  it('went through migrations that are never written again', () => {
    const { migrations } = imSqlMaterials()
    expect(migrations.map(({ id, checksum }) => [id, checksum])).toEqual([
      ['im-1', '2086da284a70c9096e0d01920064cc2f6d1c890b6b3e485cb2d0ba223c50dc43'],
      ['im-2-cards', '0960d30650308b4768b652bdeccc13c9bd9f82dc21fb28a36484d00865abf7a6'],
      ['im-3-briefs', 'b6733a13eb23b0039e60d26a26bd26b0694d9bd894fc5ab75eda61a0ca5b55cc'],
      ['im-4-jobs', 'aa81ffe5ce1e30423ea564df000c9f67fbf29c0b0896a820a1753da4a259fcbd'],
    ])
  })
})
