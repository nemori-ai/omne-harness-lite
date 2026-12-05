import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { productNameUses } from '@omne-harness/pi-ai-transport/testing'
import { ANTHROPIC_RECORDS } from '@omne-harness/pi-ai-anthropic'
import { OPENAI_RECORDS } from '@omne-harness/pi-ai-openai'

// Withdrawing a record deletes its own evidence and nothing else: a test of a shared mechanism
// binds the records of the tests, never a product record picked by name or position.
const SCAN = {
  tests: fileURLToPath(new URL('.', import.meta.url)),
  tables: { ANTHROPIC_RECORDS, OPENAI_RECORDS },
}

/** The tests that hold the own facts of the records, one entry per record. */
const EVIDENCE = ['records.spec.ts', 'output-schema.spec.ts']

/** The live runs of the examples, which name the model they send to. */
const EXAMPLES = ['examples.spec.ts']

it('names a product record only in its own evidence', () => {
  expect(productNameUses({ ...SCAN, evidence: [...EVIDENCE, ...EXAMPLES] })).toEqual([])
})
