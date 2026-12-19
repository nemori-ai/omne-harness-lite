import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { checkReasoningRoundTrips } from '@omne-harness/pi-ai-transport/testing'
import { FAMILY } from './support/deepseek.ts'

const RECORDS = fileURLToPath(new URL('fixtures/records/', import.meta.url))

it('carries back each reasoning detail of the recorded streams byte for byte from its residue and the paired thinking, keeping its text once (MD-87)', async () => {
  const { records, problems } = await checkReasoningRoundTrips(FAMILY, RECORDS)
  expect(problems).toEqual([])
  expect(records.some(({ trip }) => trip.replayed.length > 0)).toBe(true)
  for (const { label, trip } of records) expect(trip.placed, label).toBe(trip.replayed.length)
})
