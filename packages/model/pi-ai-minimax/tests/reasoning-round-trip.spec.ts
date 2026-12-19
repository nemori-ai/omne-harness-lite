import { readdirSync, readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  checkReasoningRoundTrips,
  reasoningRoundTrip,
  roundTripProblems,
} from '@omne-harness/pi-ai-transport/testing'
import { FAMILY } from './support/minimax.ts'
import { checked, recordedRequest, RECORDINGS, withBinding } from './support/requests.ts'

const LONG_REPLIES = new URL('./fixtures/long-replies/', import.meta.url)

function asked(): Record<string, unknown> {
  const request = recordedRequest()
  const parameters = (request['parameters'] as readonly { kind: string }[]).map(parameter =>
    parameter.kind === 'max-output-tokens' ? { ...parameter, value: '32768' } : parameter,
  )
  return { ...request, parameters }
}

describe('the reasoning of a real reply goes back from its residue and its paired thinking (MD-87)', () => {
  it('carries back each reasoning detail of the recorded stream byte for byte, keeping its text once', async () => {
    const { records, problems } = await checkReasoningRoundTrips(FAMILY, RECORDINGS)
    expect(problems).toEqual([])
    expect(records.map(({ trip }) => trip.replayed.length)).not.toContain(0)
    expect(records.every(({ trip }) => trip.placed === trip.replayed.length)).toBe(true)
  })

  it.each(readdirSync(LONG_REPLIES).toSorted())(
    'carries back the reasoning of the long real reply %s byte for byte, keeping its text once',
    name =>
      withBinding(checked(asked()), async binding => {
        const stream = gunzipSync(readFileSync(new URL(name, LONG_REPLIES)))
        const trip = await reasoningRoundTrip(binding, asked(), stream)
        expect(roundTripProblems(trip)).toEqual([])
        expect(trip.placed).toBe(trip.replayed.length)
      }),
  )
})
