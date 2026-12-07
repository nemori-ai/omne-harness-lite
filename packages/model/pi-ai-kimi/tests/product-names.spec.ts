import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { productNameUses } from '@omne-harness/pi-ai-transport/testing'
import { KIMI_RECORDS } from '../src/index.ts'

// Withdrawing a record deletes its own evidence and nothing else: a test of a shared mechanism
// binds the records of the tests, never a product record picked by name or position.
const SCAN = {
  tests: fileURLToPath(new URL('.', import.meta.url)),
  tables: { KIMI_RECORDS },
}

/** The tests that hold the own facts of the records, one entry per record. */
const EVIDENCE = ['output-schema.spec.ts', 'public-entry.spec.ts', 'tool-choice.spec.ts']

it('names a product record only in its own evidence', () => {
  expect(productNameUses({ ...SCAN, evidence: EVIDENCE })).toEqual([])
})
