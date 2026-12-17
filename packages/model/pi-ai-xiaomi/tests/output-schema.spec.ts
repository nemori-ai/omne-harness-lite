import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { XIAOMI_RECORDS } from '../src/records.ts'

// What each route did with a request that carried an output schema, measured 2026-12-17.
const MEASURED: Readonly<Record<string, 'supported' | 'unsupported'>> = {
  'xiaomi/mimo-v2.6-flash': 'supported',
  'xiaomi/mimo-v2.6-pro': 'unsupported',
  'xiaomi/mimo-v2.6-pro-ultraspeed': 'supported',
  'xiaomi/mimo-v2.6-flash-mopd': 'unsupported',
}
const EVIDENCE = 'packages/model/pi-ai-xiaomi/tests/fixtures/observations/output-schema.json'

it('offers an output schema on the routes measured to hold a reply to it, and on no other', () => {
  const offered = XIAOMI_RECORDS.map(record => [
    record.name,
    record.parameters['output-schema'].support,
  ])
  expect(Object.fromEntries(offered)).toEqual(MEASURED)
})

it('keeps the requests and replies of that measurement for every record it was made on', () => {
  const file = new URL(`../../../../${EVIDENCE}`, import.meta.url)
  const kept: {
    records: Record<string, { attempts: readonly { verdict: string }[] }>
  } = JSON.parse(readFileSync(file, 'utf8'))
  expect(Object.keys(kept.records).toSorted()).toEqual(Object.keys(MEASURED).toSorted())
  for (const [name, support] of Object.entries(MEASURED)) {
    const attempts = kept.records[name]?.attempts ?? []
    expect(attempts.length, name).toBeGreaterThan(0)
    const verdicts = attempts.map(attempt => attempt.verdict)
    if (support === 'supported')
      expect(
        verdicts.every(verdict => verdict === 'fits'),
        name,
      ).toBe(true)
    else
      expect(
        verdicts.some(verdict => verdict !== 'fits'),
        name,
      ).toBe(true)
  }
  for (const record of XIAOMI_RECORDS)
    expect(record.provenance['output-schema'], record.name).toMatchObject({
      measuredAt: '2026-12-17',
      evidence: EVIDENCE,
    })
})
