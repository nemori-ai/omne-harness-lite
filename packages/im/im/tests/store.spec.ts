import { expect, it } from 'vitest'
import { imStoreConformance } from '../src/testing.ts'
import { createMemoryStore } from './memory.ts'

it.each(imStoreConformance)('the register in memory: $name', async ({ run, is }) => {
  expect(await run(createMemoryStore())).toEqual(is)
})
