import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { GOOGLE_RECORDS } from '../src/records.ts'

// What each route did with a request that carried an output schema.
const MEASURED: Readonly<Record<string, 'supported' | 'unsupported'>> = {
  'google/gemini-helium': 'supported',
  'google/gemini-4-argon': 'supported',
  'google/gemini-4-carbon': 'supported',
  'google/gemini-4-hydrogen': 'supported',
  'google/gemini-4-neon': 'supported',
}
const EVIDENCE = 'packages/model/pi-ai-google/tests/fixtures/observations/output-schema.json'

it('offers an output schema on the routes measured to hold a reply to it, and on no other', () => {
  const offered = GOOGLE_RECORDS.map(record => [
    record.name,
    record.parameters['output-schema'].support,
  ])
  expect(Object.fromEntries(offered)).toEqual(MEASURED)
})

it('keeps the requests and replies of that measurement for every record it was made on', () => {
  const file = new URL(`../../../../${EVIDENCE}`, import.meta.url)
  const kept: {
    observedOn: string
    records: Record<string, { measuredAt?: string; attempts: readonly unknown[] }>
  } = JSON.parse(readFileSync(file, 'utf8'))
  expect(Object.keys(kept.records).toSorted()).toEqual(Object.keys(MEASURED).toSorted())
  for (const name of Object.keys(MEASURED))
    expect(kept.records[name]?.attempts.length, name).toBeGreaterThan(0)
  for (const record of GOOGLE_RECORDS)
    expect(record.provenance['output-schema'], record.name).toMatchObject({
      measuredAt: kept.records[record.name]?.measuredAt ?? kept.observedOn,
      evidence: EVIDENCE,
    })
})
