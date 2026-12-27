import { describe, expect, it } from 'vitest'
import {
  copyConformanceCases,
  createMemoryStore,
  storeConformanceCases,
} from '@omne-harness/workspace/testing'

describe('the memory store conforms to the repository contract', () => {
  it.each([...storeConformanceCases, ...copyConformanceCases])('$name', async conformance => {
    await expect(conformance.run(async () => createMemoryStore())).resolves.toBeUndefined()
  })
})
