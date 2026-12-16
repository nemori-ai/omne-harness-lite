import { describe, expect, it } from 'vitest'
import type { Asked, SessionCalls } from '../../../src/locality/index.ts'
import { cascadeRelayOver } from '../../../src/rows/session-provider/cascade-relay.ts'

const CONTROL = {
  principal: { who: 'maintainer' },
  tenant: { organization: 'org', account: 'acc' },
  session: 'child-2',
  operation: 'sop_child',
  intent: { kind: 'archive' },
} as never

function callsAnswering(told: Asked<unknown>): SessionCalls<'control'> & { sent: unknown[] } {
  const sent: unknown[] = []
  return {
    sent,
    call: async (_op, input) => (sent.push(input), told),
    withdraw: () => undefined,
  }
}

describe('the control of a cascade, made by the process that holds the child', () => {
  it('passes the outcome of the holder on as it was given, with the same operation', async () => {
    const calls = callsAnswering({ kind: 'answered', answer: { ok: { revision: '3' } } })
    expect(await cascadeRelayOver(() => calls).control(CONTROL)).toEqual({ ok: { revision: '3' } })
    expect(calls.sent).toEqual([CONTROL])
  })

  it('makes the control here when no calls are laid: one process alone', async () => {
    expect(await cascadeRelayOver(() => undefined).control(CONTROL)).toBeUndefined()
  })

  it('a holder that fell is unavailable; one whose answer is lost is unknown under the same operation', async () => {
    const down = callsAnswering({ kind: 'unavailable', diagnostic: 'unit_holder_down' })
    expect(await cascadeRelayOver(() => down).control(CONTROL)).toEqual({
      failure: {
        kind: 'unavailable',
        owner: '@omne-harness/session-provider',
        diagnostic: 'unit_holder_down',
      },
    })
    for (const told of [
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
      { kind: 'answered', answer: 'no outcome' },
      { kind: 'absent' },
    ] as const) {
      const lost = callsAnswering(told)
      expect(await cascadeRelayOver(() => lost).control(CONTROL)).toEqual({
        failure: { kind: 'commit-unknown', operation: 'sop_child' },
      })
    }
  })
})
