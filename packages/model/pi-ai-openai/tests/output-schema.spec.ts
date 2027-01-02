import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { OPENAI_RECORDS } from '../src/records.ts'

// What each route did with a request that carried an output schema, measured 2026-12-04 unless named below.
const MEASURED: Readonly<Record<string, 'supported' | 'unsupported'>> = {
  'gpt-6.3-astra': 'supported',
  'openai/gpt-6.3-astra': 'supported',
  'gpt-6-luna': 'unsupported',
  'openai/gpt-5.6-luna': 'supported',
  'openai/gpt-5.6-luna-pro': 'supported',
  'openai/gpt-5.6-terra': 'supported',
  'openai/gpt-5.6-terra-pro': 'supported',
  'openai/gpt-6-astra-pro': 'supported',
  'openai/gpt-6-luna': 'supported',
  'openai/gpt-6-luna-pro': 'supported',
  'openai/gpt-6-sol-pro': 'supported',
  'openai/gpt-6.1-sol': 'supported',
  'openai/gpt-6.1-terra': 'supported',
  'openai/gpt-6.1-terra-pro': 'supported',
  'openai/gpt-6.2-astra': 'supported',
  'openai/gpt-6.2-astra-pro': 'supported',
  'openai/gpt-6.2-sol-pro': 'supported',
  'openai/gpt-6.2-sol': 'supported',
}
// A route with no credential at hand that day: it states unsupported and its fact says it was not measured.
const UNMEASURED: readonly string[] = ['gpt-6-luna']
// The routes measured on a later day than the rest.
const MEASURED_ON: Readonly<Record<string, string>> = {
  'gpt-6.3-astra': '2026-12-12',
  'openai/gpt-6.3-astra': '2026-12-12',
  'openai/gpt-6.2-astra-pro': '2027-01-01',
  'openai/gpt-6.2-sol-pro': '2027-01-01',
  'openai/gpt-6.1-terra-pro': '2027-01-01',
}
const EVIDENCE = 'packages/model/pi-ai-openai/tests/fixtures/observations/output-schema.json'

it('offers an output schema on the routes measured to hold a reply to it, and on no other', () => {
  const offered = OPENAI_RECORDS.map(record => [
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
  for (const record of OPENAI_RECORDS)
    if ('provenance' in record)
      expect(record.provenance['output-schema'], record.name).toMatchObject({
        measuredAt: MEASURED_ON[record.name] ?? '2026-12-04',
        evidence: EVIDENCE,
      })
})
