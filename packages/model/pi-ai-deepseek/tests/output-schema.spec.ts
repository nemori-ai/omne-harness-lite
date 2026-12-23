import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { DEEPSEEK_RECORDS } from '../src/records.ts'

// What each route did with a request that carried an output schema, measured 2026-12-04, V4.1 Flash 1214 on 2026-12-22.
const MEASURED: Readonly<Record<string, 'supported' | 'unsupported'>> = {
  'deepseek/deepseek-v4-flash': 'supported',
  'deepseek/deepseek-v4-flash-0731': 'supported',
  'deepseek/deepseek-v4-flash-vision-exp': 'supported',
  'deepseek/deepseek-v4-pro': 'supported',
  'deepseek/deepseek-v4-pro-0813': 'supported',
  'deepseek/deepseek-v4.1-flash': 'supported',
  'deepseek/deepseek-v4.1-flash-1017': 'supported',
  'deepseek/deepseek-v4.1-flash-1214': 'supported',
}
// A route with no credential at hand that day: it states unsupported and its fact says it was not measured.
const UNMEASURED: readonly string[] = []
type Kept = Readonly<{ attempts: readonly unknown[]; measuredAt?: string }>
const EVIDENCE = 'packages/model/pi-ai-deepseek/tests/fixtures/observations/output-schema.json'

it('offers an output schema on the routes measured to hold a reply to it, and on no other', () => {
  const offered = DEEPSEEK_RECORDS.map(record => [
    record.name,
    record.parameters['output-schema'].support,
  ])
  expect(Object.fromEntries(offered)).toEqual(MEASURED)
})

it('keeps the requests and replies of that measurement for every record it was made on', () => {
  const file = new URL(`../../../../${EVIDENCE}`, import.meta.url)
  const kept: { records: Record<string, Kept> } = JSON.parse(readFileSync(file, 'utf8'))
  const measured = Object.keys(MEASURED).filter(name => !UNMEASURED.includes(name))
  expect(Object.keys(kept.records).toSorted()).toEqual(measured.toSorted())
  for (const name of measured) expect(kept.records[name]?.attempts.length, name).toBeGreaterThan(0)
  for (const record of DEEPSEEK_RECORDS)
    if ('provenance' in record)
      expect(record.provenance['output-schema'], record.name).toMatchObject({
        measuredAt: kept.records[record.name]?.measuredAt ?? '2026-12-04',
        evidence: EVIDENCE,
      })
})
