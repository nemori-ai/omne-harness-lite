import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { checkReasoningRoundTrips } from '@omne-harness/pi-ai-transport/testing'
import { fixtureMedia } from './support/beeps.ts'
import { FIXTURES_ROOT, RECORDS_DIRECTORY } from './support/fixture-files.ts'
import { FAMILY } from './support/openai.ts'

it('carries back each reasoning item of the recorded streams byte for byte from its residue and the paired thinking, keeping its summary text once (MD-87)', async () => {
  const { records, problems } = await checkReasoningRoundTrips(
    FAMILY,
    join(fileURLToPath(FIXTURES_ROOT), RECORDS_DIRECTORY),
    fixtureMedia,
  )
  expect(problems).toEqual([])
  expect(records.some(({ trip }) => trip.placed > 0)).toBe(true)
})
