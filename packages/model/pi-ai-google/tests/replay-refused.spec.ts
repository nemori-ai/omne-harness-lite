import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { GOOGLE_RECORDS } from '../src/records.ts'
import { googleHooks, signatureRefused } from '../src/rules.ts'

type Observed = Readonly<{
  samples: Readonly<{ 'replay-refused': Readonly<{ status: number; body: unknown }> }>
}>
const observed = JSON.parse(
  readFileSync(new URL('./fixtures/observations/replay-refusal.json', import.meta.url), 'utf8'),
) as Observed
const refused = observed.samples['replay-refused']

describe('a thought signature the upstream does not take (C7)', () => {
  it('is read from the answer OpenRouter gave on 2026-12-14', () => {
    expect(refused.status).toBe(400)
    expect(signatureRefused(refused.status, JSON.stringify(refused.body))).toBe(
      'thought_signature_invalid',
    )
  })

  it('is no other 400, and no other status', () => {
    const other = JSON.stringify({ error: { message: 'Provider returned error', code: 400 } })
    expect(signatureRefused(400, other)).toBeNull()
    expect(signatureRefused(500, JSON.stringify(refused.body))).toBeNull()
  })

  it('is what every Gemini record recognizes', () => {
    for (const record of GOOGLE_RECORDS)
      expect(googleHooks(record).replayRefused).toBe(signatureRefused)
  })
})
