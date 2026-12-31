import { expect, it } from 'vitest'
import { imStoreConformance } from '../src/testing.ts'
import { createMemoryImStore } from '../src/testing-memory.ts'

it.each(imStoreConformance)('the register in memory: $name', async ({ run, is }) => {
  expect(await run(createMemoryImStore())).toEqual(is)
})
