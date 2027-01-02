import { describe, expect, it } from 'vitest'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { expectRoundTrip, readSample } from './fixtures/samples.ts'

const create = sessionProtocol.operations['create-session']
const select = sessionProtocol.operations['select-loop']
const base = { createCallId: 'create', purpose: '' }
const REASONS = ['unknown-name', 'disabled', 'not-allowed', 'unfit']

describe('create-session with a loop', () => {
  it('takes the name of the loop the session starts with, or none', () => {
    expectRoundTrip(create.body, base)
    expectRoundTrip(create.body, { ...base, definition: 'coding', loop: 'careful' })
    expect(readSample(create.body, { ...base, loop: '' }).ok).toBe(false)
    expect(readSample(create.body, { ...base, loop: 7 }).ok).toBe(false)
  })

  it('a refused creation says which loop it could not start with and why', () => {
    expectRoundTrip(create.outcomes.invalid, {})
    for (const reason of REASONS)
      expectRoundTrip(create.outcomes.invalid, { loop: { reason, detail: null } })
    const refused = { loop: { reason: 'unfit', detail: 'no tool named Shell' } }
    expectRoundTrip(create.outcomes.invalid, refused)
    expect(
      readSample(create.outcomes.invalid, { loop: { reason: 'other', detail: null } }).ok,
    ).toBe(false)
  })
})

describe('select-loop: a refusal', () => {
  it('keeps its two reasons and says which of the four it is', () => {
    const refused = { reason: 'disabled', detail: 'no tool named Shell', refusal: 'unfit' }
    expectRoundTrip(select.outcomes.invalid, refused)
    expectRoundTrip(select.outcomes.invalid, { reason: 'unknown-name', detail: null })
    for (const refusal of REASONS)
      expectRoundTrip(select.outcomes.invalid, { reason: 'disabled', detail: null, refusal })
    expect(readSample(select.outcomes.invalid, { reason: 'unfit', detail: null }).ok).toBe(false)
  })
})
