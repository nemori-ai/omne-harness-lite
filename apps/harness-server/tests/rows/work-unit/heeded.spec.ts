import { expect, it } from 'vitest'
import { productionStorageCatalog } from '../../../src/rows/storage/production-catalog.ts'
import { HEEDED } from '../../../src/rows/work-unit/heeded.ts'

it('every participant a watch heeds is one of the storage that has tables of its own to write: another would never be heard', async () => {
  const { participants } = await productionStorageCatalog()
  const known = new Set(
    participants.flatMap(each => (each.ownedTables.length > 0 ? [each.participant] : [])),
  )
  const heeded = [...new Set(Object.values(HEEDED).flat())]
  expect(heeded.length).toBeGreaterThan(0)
  expect(heeded.filter(name => !known.has(name))).toEqual([])
})
