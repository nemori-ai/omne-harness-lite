import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { productNameUses } from '@omne-harness/pi-ai-transport/testing'
import {
  OPENAI_DECISIONS_RECORDS,
  OPENAI_DIRECT_DECISIONS_RECORDS,
  OPENAI_IMAGES_RECORDS,
  OPENAI_LIVE_RECORDS,
  OPENAI_RECORDS,
} from '@omne-harness/pi-ai-openai'

// Withdrawing a record deletes its own evidence and nothing else: a test of a shared mechanism
// binds the records of the tests, never a product record picked by name or position.
const SCAN = {
  tests: fileURLToPath(new URL('.', import.meta.url)),
  tables: {
    OPENAI_RECORDS,
    OPENAI_DECISIONS_RECORDS,
    OPENAI_DIRECT_DECISIONS_RECORDS,
    OPENAI_IMAGES_RECORDS,
    OPENAI_LIVE_RECORDS,
  },
}

/** The tests that hold the own facts of the records, one entry per record. */
const EVIDENCE = [
  'records.spec.ts',
  'records.spec-d.ts',
  'output-schema.spec.ts',
  'image-generation.spec.ts',
]

/** The live runs of the examples, which name the model they send to. */
const EXAMPLES = ['examples.spec.ts']

it('names a product record only in its own evidence', () => {
  expect(productNameUses({ ...SCAN, evidence: [...EVIDENCE, ...EXAMPLES] })).toEqual([])
})
