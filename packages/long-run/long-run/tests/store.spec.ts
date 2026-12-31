import { expect, it } from 'vitest'
import { createMemoryLongRunStore, longRunStoreConformance } from '@omne-harness/long-run/testing'

it.each(longRunStoreConformance)('the store in memory: $name', async ({ run, is }) => {
  expect(await run(createMemoryLongRunStore())).toEqual(is)
})
