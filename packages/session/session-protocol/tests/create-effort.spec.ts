import { writeJsonText } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { sessionProtocol } from '@omne-harness/session-protocol'
import { expectRoundTrip, limits, readSample, tree } from './fixtures/samples.ts'

const create = sessionProtocol.operations['create-session']
const base = { createCallId: 'create', purpose: '', model: 'anthropic/claude-sonnet-5' }

type Written = ReturnType<typeof create.outcomes.invalid.write>
const jsonOf = (written: Written) => (written.ok ? JSON.parse(writeJsonText(written.value)) : null)

describe('create-session with a reasoning effort (revision 9)', () => {
  it('takes one of the four efforts, as select-model does, and no other', () => {
    for (const reasoningEffort of ['low', 'medium', 'high', 'xhigh', 'max'])
      expectRoundTrip(create.body, { ...base, reasoningEffort })
    expect(readSample(create.body, { ...base, reasoningEffort: 'ultra' }).ok).toBe(false)
    expect(readSample(create.body, { ...base, reasoningEffort: '' }).ok).toBe(false)
  })

  it('a caller of an earlier revision cannot name one', () => {
    expect(create.body.read(tree({ ...base, reasoningEffort: 'high' }), limits, 8).ok).toBe(false)
    expect(create.body.read(tree(base), limits, 8).ok).toBe(true)
  })

  it('a refused creation says what of the model did not fit; an earlier reader gets the empty body it knows', () => {
    for (const reason of ['unsupported-effort', 'effort-without-model'])
      expectRoundTrip(create.outcomes.invalid, { model: { reason } })
    expect(readSample(create.outcomes.invalid, { model: { reason: 'other' } }).ok).toBe(false)
    const refused = { model: { reason: 'unsupported-effort' } }
    expect(jsonOf(create.outcomes.invalid.write(refused as never, limits, 8))).toEqual({})
  })
})
