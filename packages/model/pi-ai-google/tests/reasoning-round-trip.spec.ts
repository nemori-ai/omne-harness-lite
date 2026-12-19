import { expect, it } from 'vitest'
import { checkReasoningRoundTrips } from '@omne-harness/pi-ai-transport/testing'
import { FAMILY } from './support/google.ts'
import { RECORDINGS } from './support/requests.ts'

// The sealed item is ciphertext: no text of it lies in the thinking, so the residue is the whole item.
it('carries back each encrypted reasoning item of the recorded streams byte for byte from its residue (MD-87)', async () => {
  const { records, problems } = await checkReasoningRoundTrips(FAMILY, RECORDINGS)
  expect(problems).toEqual([])
  expect(records.some(({ trip }) => trip.replayed.length > 0)).toBe(true)
  for (const { label, trip } of records) expect(trip.placed, label).toBe(0)
})
