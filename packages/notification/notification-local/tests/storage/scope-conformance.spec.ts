// @module-tag slow
// Opens a real SQLite storage with its worker threads for every case.
import { afterEach, describe, expect, it } from 'vitest'
import { scopeConformanceCases } from '@omne-harness/notification/testing'
import { openSqlWorld, type SqlWorld } from './world.ts'

describe('the release seam holds over the SQL store', () => {
  const open: SqlWorld[] = []
  afterEach(async () => {
    await Promise.all(open.splice(0).map(world => world.close()))
  })

  for (const conformance of scopeConformanceCases)
    it(conformance.name, async () => {
      const run = conformance.run(async () => {
        const world = await openSqlWorld()
        open.push(world)
        return world.store
      })
      await expect(run).resolves.toBeUndefined()
    })
})
