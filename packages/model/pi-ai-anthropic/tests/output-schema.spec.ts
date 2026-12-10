import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { ANTHROPIC_RECORDS } from '../src/records.ts'

// What each route did with a request that carried an output schema, measured 2026-12-04.
const MEASURED: Readonly<Record<string, 'supported' | 'unsupported'>> = {
  'anthropic/claude-fable-5.1': 'supported',
  'anthropic/claude-fable-5.2': 'supported',
  'anthropic/claude-haiku-5.5': 'supported',
  'anthropic/claude-opus-5': 'supported',
  'anthropic/claude-opus-5.5': 'supported',
  'anthropic/claude-sonnet-5': 'supported',
  'anthropic/claude-sonnet-5.5': 'supported',
}
// A route with no credential at hand that day: it states unsupported and its fact says it was not measured.
const UNMEASURED: readonly string[] = []
const EVIDENCE = 'packages/model/pi-ai-anthropic/tests/fixtures/observations/output-schema.json'

it('offers an output schema on the routes measured to hold a reply to it, and on no other', () => {
  const offered = ANTHROPIC_RECORDS.map(record => [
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
  for (const record of ANTHROPIC_RECORDS)
    if ('provenance' in record)
      expect(record.provenance['output-schema'], record.name).toMatchObject({
        measuredAt: '2026-12-04',
        evidence: EVIDENCE,
      })
})
