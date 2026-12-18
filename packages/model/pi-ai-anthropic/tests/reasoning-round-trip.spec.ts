import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { checkReasoningRoundTrips } from '@omne-harness/pi-ai-transport/testing'
import { FIXTURES_ROOT, RECORDS_DIRECTORY } from './support/fixture-files.ts'
import { FAMILY } from './support/anthropic.ts'

it('carries back each thinking block of the recorded streams byte for byte from its residue and the paired thinking, keeping its text once (MD-87)', async () => {
  const { records, problems } = await checkReasoningRoundTrips(
    FAMILY,
    join(fileURLToPath(FIXTURES_ROOT), RECORDS_DIRECTORY),
  )
  expect(problems).toEqual([])
  expect(records.some(({ trip }) => trip.replayed.length > 0)).toBe(true)
  for (const { label, trip } of records) expect(trip.placed, label).toBe(trip.replayed.length)
})
