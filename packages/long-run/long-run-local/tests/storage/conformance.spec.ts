// @module-tag slow
// Opens a real SQLite storage with its worker threads for every case.
import { expect, it } from 'vitest'
import { longRunStoreConformance } from '@omne-harness/long-run/testing'
import { openSqlWorld } from './world.ts'

it.each(longRunStoreConformance)('the SQL store: $name', async ({ run, is }) => {
  const world = await openSqlWorld()
  try {
    expect(await run(world.store)).toEqual(is)
  } finally {
    await world.close()
  }
})
