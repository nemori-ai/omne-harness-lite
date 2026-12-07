import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { productNameUses } from '@omne-harness/pi-ai-transport/testing'
import { GLM_RECORDS } from '../src/index.ts'

// Withdrawing a record deletes its own evidence and nothing else: a test of a shared mechanism
// binds the records of the tests, never a product record picked by name or position.
const SCAN = {
  tests: fileURLToPath(new URL('.', import.meta.url)),
  tables: { GLM_RECORDS },
}

/** The tests that hold the own facts of the records, one entry per record. */
const EVIDENCE = ['output-schema.spec.ts', 'public-entry.spec.ts', 'tool-choice.spec.ts']

/** The tests that still pick a product record: createGlmFamily binds only the product records, so a record of the tests needs a seam in src first. */
const PENDING = ['projection.spec.ts', 'text-reference.spec.ts']

it('names a product record only in its own evidence, besides the tests that wait for a seam', () => {
  expect(productNameUses({ ...SCAN, evidence: [...EVIDENCE, ...PENDING] })).toEqual([])
})

it('lists as waiting only the tests that still pick a product record', () => {
  const waiting = new Set(productNameUses({ ...SCAN, evidence: EVIDENCE }).map(use => use.file))
  expect([...waiting].toSorted()).toEqual(PENDING.toSorted())
})
