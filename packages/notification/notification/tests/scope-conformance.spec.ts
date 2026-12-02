import { describe, expect, it } from 'vitest'
import { createMemoryStore, scopeConformanceCases } from '@omne-harness/notification/testing'

describe('the release seam holds over the memory store', () => {
  for (const conformance of scopeConformanceCases)
    it(conformance.name, async () => {
      await expect(conformance.run(async () => createMemoryStore())).resolves.toBeUndefined()
    })
})
