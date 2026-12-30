import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { KIMI_RECORDS } from '../src/records.ts'

// What each route did with a request that carried an output schema, measured 2026-12-04.
const MEASURED: Readonly<Record<string, 'supported' | 'unsupported'>> = {
  'moonshotai/kimi-k2.7-code': 'supported',
  'moonshotai/kimi-k3': 'supported',
  'moonshotai/kimi-k3.1-pro': 'supported',
  'moonshotai/kimi-k3.2-flash': 'supported',
}
// A route with no credential at hand that day: it states unsupported and its fact says it was not measured.
const UNMEASURED: readonly string[] = []
const EVIDENCE = 'packages/model/pi-ai-kimi/tests/fixtures/observations/output-schema.json'

it('offers an output schema on the routes measured to hold a reply to it, and on no other', () => {
  const offered = KIMI_RECORDS.map(record => [
    record.name,
    record.parameters['output-schema'].support,
  ])
  expect(Object.fromEntries(offered)).toEqual(MEASURED)
})

it('keeps the requests and replies of that measurement for every record it was made on', () => {
  const file = new URL(`../../../../${EVIDENCE}`, import.meta.url)
  const kept: { records: Record<string, { attempts: readonly unknown[] }> } = JSON.parse(
    readFileSync(file, 'utf8'),
  )
  const measured = Object.keys(MEASURED).filter(name => !UNMEASURED.includes(name))
  expect(Object.keys(kept.records).toSorted()).toEqual(measured.toSorted())
  for (const name of measured) expect(kept.records[name]?.attempts.length, name).toBeGreaterThan(0)
  for (const record of KIMI_RECORDS)
    if ('provenance' in record)
      expect(record.provenance['output-schema'], record.name).toMatchObject({
        measuredAt: record.name === 'moonshotai/kimi-k3.2-flash' ? '2026-12-30' : '2026-12-04',
        evidence: EVIDENCE,
      })
})
