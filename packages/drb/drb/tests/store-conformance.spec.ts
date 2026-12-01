import { describe, it } from 'vitest'
import { createMemoryStore, storeConformance } from '../src/testing/index.ts'

describe('the memory store conforms to the repository contract', () => {
  it.each(storeConformance.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(async () => createMemoryStore())
  })
})
