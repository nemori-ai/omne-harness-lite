import { describe, expect, it } from 'vitest'
import {
  compactionHeadValue,
  decodeCompactionHandoff,
  decodeCompactionHead,
  decodeCompactionOutcome,
} from '../src/index.ts'
import { sampleCompactionInput } from '../src/testing.ts'

function roundTrip(input: unknown) {
  const head = compactionHeadValue(input as never)
  if ('failure' in head) throw new Error(JSON.stringify(head.failure))
  return decodeCompactionHead(JSON.parse(JSON.stringify(head.ok)))
}

const baton = {
  text: 'folded state',
  archive: 'ses_0',
  originChain: ['ses_a', 'ses_b'],
  diagnostic: 'predicted distortion above threshold',
}

describe('the optional history metadata of a compaction input', () => {
  it('round-trips archive, originChain and canHandoff', () => {
    const base = sampleCompactionInput()
    const history = {
      ...base.history,
      archive: 'ses_0',
      originChain: ['ses_a', 'ses_b'],
      canHandoff: true,
    }
    const { entries: _kept, ...told } = history
    expect(roundTrip({ ...base, history })).toMatchObject({ ok: { history: told } })
  })

  it('keeps the fields absent when the holder supplies none', () => {
    const decoded = roundTrip(sampleCompactionInput())
    if (!('ok' in decoded)) throw new Error(JSON.stringify(decoded.failure))
    expect(decoded.ok.history).not.toHaveProperty('archive')
    expect(decoded.ok.history).not.toHaveProperty('originChain')
    expect(decoded.ok.history).not.toHaveProperty('canHandoff')
  })

  it('round-trips a target profile that carries a tenant defaultReasoningEffort', () => {
    const base = sampleCompactionInput()
    const profile = { ...base.target.profile, defaultReasoningEffort: 'medium' as const }
    const decoded = roundTrip({ ...base, target: { ...base.target, profile } })
    if (!('ok' in decoded)) throw new Error(JSON.stringify(decoded.failure))
    expect(decoded.ok.target.profile.defaultReasoningEffort).toBe('medium')
  })

  it.each([
    ['a numeric archive', { archive: 1 }],
    ['an empty archive', { archive: '' }],
    ['a non-array originChain', { originChain: 'ses_a' }],
    ['an originChain with a non-string', { originChain: ['ses_a', 2] }],
    ['a non-boolean canHandoff', { canHandoff: 'yes' }],
    ['a member nobody declared', { handedOff: true }],
  ])('refuses %s', (_case, extra) => {
    const base = sampleCompactionInput()
    const head = compactionHeadValue({
      ...base,
      history: { ...base.history, ...extra },
    } as never)
    if ('failure' in head) return
    expect(decodeCompactionHead(head.ok)).toMatchObject({ failure: {} })
  })
})

describe('a handoff-advised outcome', () => {
  it('round-trips the baton', () => {
    const outcome = { kind: 'handoff-advised', baton, diagnostic: 'over threshold' }
    expect(decodeCompactionOutcome(JSON.stringify(outcome))).toEqual({ ok: outcome })
  })

  it('accepts a baton without an archive and an empty origin chain', () => {
    const bare = { ...baton, archive: null, originChain: [] }
    const outcome = { kind: 'handoff-advised', baton: bare, diagnostic: 'over threshold' }
    expect(decodeCompactionOutcome(JSON.stringify(outcome))).toEqual({ ok: outcome })
  })

  it.each([
    ['no baton', { kind: 'handoff-advised', diagnostic: 'over threshold' }],
    [
      'a baton without text',
      { kind: 'handoff-advised', baton: { ...baton, text: undefined }, diagnostic: 'd' },
    ],
    [
      'a numeric archive',
      { kind: 'handoff-advised', baton: { ...baton, archive: 7 }, diagnostic: 'd' },
    ],
    ['a missing diagnostic', { kind: 'handoff-advised', baton }],
    ['an empty diagnostic', { kind: 'handoff-advised', baton, diagnostic: '' }],
    [
      'an extra baton member',
      { kind: 'handoff-advised', baton: { ...baton, extra: 1 }, diagnostic: 'd' },
    ],
  ])('refuses %s', (_case, value) => {
    expect(decodeCompactionOutcome(JSON.stringify(value))).toMatchObject({ failure: {} })
  })
})

describe('a processed compaction handoff', () => {
  const consumer = { owner: 'agent', work: 'exec-1', position: 'model-1', purpose: 'main' }
  const completion = sampleCompactionInput().history.source

  it.each(['adopted', 'handed-off', 'excluded', 'failed'])(
    'accepts the %s disposition',
    disposition => {
      const value = { kind: 'processed', consumer, disposition, completion }
      expect(decodeCompactionHandoff(JSON.stringify(value))).toEqual({ ok: value })
    },
  )

  it('refuses a disposition outside the vocabulary', () => {
    const value = { kind: 'processed', consumer, disposition: 'passed-on', completion }
    expect(decodeCompactionHandoff(JSON.stringify(value))).toMatchObject({ failure: {} })
  })
})
