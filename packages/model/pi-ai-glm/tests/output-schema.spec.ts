import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { GLM_RECORDS } from '../src/records.ts'

// What each route did with a request that carried an output schema, measured 2026-12-04 unless named below.
const MEASURED: Readonly<Record<string, 'supported' | 'unsupported'>> = {
  'z-ai/glm-5.4': 'supported',
  'z-ai/glm-5.3': 'unsupported',
  'z-ai/glm-5.3-flash': 'supported',
  'z-ai/glm-5.3-flashx': 'supported',
  'z-ai/glm-5.3-flashx-legal': 'supported',
  'z-ai/glm-5.3-prime': 'unsupported',
}
// A route with no credential at hand that day: it states unsupported and its fact says it was not measured.
const UNMEASURED: readonly string[] = []
// The routes measured on a later day than the rest.
const MEASURED_ON: Readonly<Record<string, string>> = { 'z-ai/glm-5.4': '2027-01-01' }
const EVIDENCE = 'packages/model/pi-ai-glm/tests/fixtures/observations/output-schema.json'

it('offers an output schema on the routes measured to hold a reply to it, and on no other', () => {
  const offered = GLM_RECORDS.map(record => [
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
  for (const record of GLM_RECORDS)
    if ('provenance' in record)
      expect(record.provenance['output-schema'], record.name).toMatchObject({
        measuredAt: MEASURED_ON[record.name] ?? '2026-12-04',
        evidence: EVIDENCE,
      })
})
