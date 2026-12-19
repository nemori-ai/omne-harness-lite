import { decodeConsumptionId } from '@omne-harness/agent-contract'
import { describe, expect, it } from 'vitest'
import { inlineHeard } from '../src/engine/answers.ts'

const consumption = (() => {
  const decoded = decodeConsumptionId('compaction/heard')
  if (!('ok' in decoded)) throw new Error('consumption id')
  return decoded.ok
})()

describe('what the decider hears of an answer the record holds in itself', () => {
  it('hears each kind as the record wrote it, and a handoff as not ok with its diagnostic', () => {
    expect(inlineHeard({ kind: 'inline', value: { ok: true, text: 'v' } })).toEqual({
      ok: true,
      text: 'v',
    })
    expect(inlineHeard({ kind: 'rejected', consumption, reason: 'no' })).toEqual({
      ok: false,
      rejected: 'reply',
      text: 'no',
    })
    expect(
      inlineHeard({
        kind: 'failed',
        consumption: null,
        cause: { kind: 'cannot-fit', reason: 'after-compaction' },
        diagnostic: 'd',
      }),
    ).toEqual({ ok: false, failed: true, text: { kind: 'cannot-fit', reason: 'after-compaction' } })
    expect(inlineHeard({ kind: 'handed-off', consumption, diagnostic: 'sensor' })).toEqual({
      ok: false,
      handedOff: true,
      text: 'sensor',
    })
  })
})
