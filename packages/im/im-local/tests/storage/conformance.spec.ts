// @module-tag slow
// Opens a real SQLite storage with its worker threads for every case.
import { expect, it } from 'vitest'
import { imStoreConformance } from '@omne-harness/im/testing'
import { openSqlWorld } from './world.ts'

it.each(imStoreConformance)('the SQL store: $name', async ({ run, is }) => {
  const world = await openSqlWorld()
  try {
    expect(await run(world.store)).toEqual(is)
  } finally {
    await world.close()
  }
})
