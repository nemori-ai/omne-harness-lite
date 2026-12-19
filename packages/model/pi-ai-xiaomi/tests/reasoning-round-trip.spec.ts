import { expect, it } from 'vitest'
import { checkReasoningRoundTrips } from '@omne-harness/pi-ai-transport/testing'
import { FAMILY } from './support/xiaomi.ts'
import { RECORDINGS } from './support/requests.ts'

it('carries back each reasoning detail of the recorded streams byte for byte from its residue and the paired thinking, keeping its text once (MD-87)', async () => {
  const { records, problems } = await checkReasoningRoundTrips(FAMILY, RECORDINGS)
  expect(problems).toEqual([])
  expect(records.some(({ trip }) => trip.replayed.length > 0)).toBe(true)
  for (const { label, trip } of records) expect(trip.placed, label).toBe(trip.replayed.length)
})
