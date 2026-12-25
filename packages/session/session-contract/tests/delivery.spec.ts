import { describe, expect, it } from 'vitest'
import { deliveryOf, type SessionFailure } from '@omne-harness/session-contract'
import { operationId } from '@omne-harness/session-contract/testing'

const read = (failure: SessionFailure) => deliveryOf({ failure })

describe('what the answer to an input means to whoever sent it', () => {
  it('it arrived when it was taken, or when its operation is there with other words', () => {
    expect(deliveryOf({ ok: {} })).toEqual({ kind: 'arrived' })
    expect(read({ kind: 'conflict', operation: operationId('sent') })).toEqual({ kind: 'arrived' })
  })

  it.each([
    [{ kind: 'archived' }, 'archived'],
    [{ kind: 'frozen', verdict: null }, 'frozen'],
    [{ kind: 'denied', action: 'accept' }, 'denied'],
    [{ kind: 'login-required' }, 'denied'],
    [{ kind: 'invalid', field: 'value', reason: 'no text' }, 'invalid', 'value: no text'],
    [{ kind: 'limited', resource: 'input-bytes', limit: 1 }, 'invalid'],
  ] as const)('%j: no other try brings it there', (failure, reason, detail?: string) => {
    expect(read(failure)).toMatchObject({ kind: 'refused', reason, ...(detail && { detail }) })
  })

  it.each([
    { kind: 'limited', resource: 'pending-inputs', limit: 1 },
    { kind: 'unavailable', owner: 'session', diagnostic: 'not now' },
  ] as const)('%j: another try may', failure => {
    expect(read(failure).kind).toBe('later')
  })

  it('is not known when the commit is not', () => {
    const failure = { kind: 'commit-unknown', operation: operationId('sent') } as const
    expect(read(failure)).toEqual({ kind: 'unknown' })
  })
})
