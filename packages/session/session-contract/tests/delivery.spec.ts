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
    [{ kind: 'limited', resource: 'input-bytes', limit: 1 }, 'invalid', 'more than 1 bytes'],
    [{ kind: 'not-found' }, 'denied', 'not-found'],
    [{ kind: 'unsupported' }, 'invalid', 'unsupported'],
    [{ kind: 'no-input' }, 'invalid', 'no-input'],
    [{ kind: 'nothing-pending' }, 'invalid', 'nothing-pending'],
    [{ kind: 'cancelled' }, 'invalid', 'cancelled'],
  ] as const)('%j: no other try brings it there', (failure, reason, detail?: string) => {
    expect(read(failure)).toMatchObject({ kind: 'refused', reason, ...(detail && { detail }) })
  })

  it.each([
    [{ kind: 'unavailable', owner: 'session', diagnostic: 'not now' }, 'session: not now'],
    [{ kind: 'quarantined', diagnostic: 'set aside' }, 'set aside'],
    [{ kind: 'stale-advance', current: null }, 'stale-advance'],
    [{ kind: 'not-ready' }, 'not-ready'],
    [{ kind: 'run-active' }, 'run-active'],
  ] as const)('%j: another try may', (failure, diagnostic) => {
    expect(read(failure)).toEqual({ kind: 'later', diagnostic })
  })

  it('a full session says so: what makes it take in what waits may bring it there', () => {
    const failure = { kind: 'limited', resource: 'pending-inputs', limit: 1 } as const
    const diagnostic = 'pending-inputs is full'
    expect(read(failure)).toEqual({ kind: 'later', diagnostic, full: true })
  })

  it('is not known when the commit is not', () => {
    const failure = { kind: 'commit-unknown', operation: operationId('sent') } as const
    expect(read(failure)).toEqual({ kind: 'unknown' })
  })
})
