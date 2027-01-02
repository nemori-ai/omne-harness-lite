import { describe, expect, it } from 'vitest'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { expectRoundTrip, readSample } from './fixtures/samples.ts'

const create = sessionProtocol.operations['create-session']
const base = { createCallId: 'create', purpose: '', model: 'anthropic/claude-sonnet-5' }

describe('create-session with a reasoning effort', () => {
  it('takes one of the four efforts, as select-model does, and no other', () => {
    for (const reasoningEffort of ['low', 'medium', 'high', 'xhigh', 'max'])
      expectRoundTrip(create.body, { ...base, reasoningEffort })
    expect(readSample(create.body, { ...base, reasoningEffort: 'ultra' }).ok).toBe(false)
    expect(readSample(create.body, { ...base, reasoningEffort: '' }).ok).toBe(false)
  })

  it('a refused creation says what of the model did not fit', () => {
    for (const reason of ['unsupported-effort', 'effort-without-model'])
      expectRoundTrip(create.outcomes.invalid, { model: { reason } })
    expect(readSample(create.outcomes.invalid, { model: { reason: 'other' } }).ok).toBe(false)
  })
})
