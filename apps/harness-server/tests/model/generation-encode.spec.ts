import { generationEncodeProblems } from '@omne-harness/pi-ai-transport/testing'
import { describe, expect, it } from 'vitest'
import { releaseGenerationFamilies } from '../../src/model/families.ts'
import { MODEL_TRANSPORT_LIMITS } from '../../src/local/operator-defaults.ts'

// What a generation may be given, its own transport never refuses before it is sent (#5b): every
// record of every generation family the release ships, under the budget the local deployment reads
// with, encodes a prompt in any script beside media small, or past that budget.
const json = MODEL_TRANSPORT_LIMITS.json
const mediaBytes = [1024, json.maxBytes + 1024]

describe('every generation the release ships', () => {
  for (const family of releaseGenerationFamilies())
    it(`of ${family.owner} encodes whatever its prompt and media of any allowed size`, async () => {
      expect(await generationEncodeProblems(family, { json, mediaBytes })).toEqual([])
    })
})
