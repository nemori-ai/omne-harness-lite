import { expect, it } from 'vitest'
import { deriveSessionOperation } from '../src/operations.ts'

const head = { kind: 'selection-request', tenant: 't1', session: 'ses_a' as never } as const

it('a change of the selection asked by another domain is one operation for the same owner and request, and another for any other', () => {
  const one = deriveSessionOperation({ ...head, owner: 'drb', request: 'call-1' })
  expect(deriveSessionOperation({ ...head, owner: 'drb', request: 'call-1' })).toBe(one)
  expect(one).toMatch(/^sop_[0-9a-f]{64}$/u)
  const others = [
    { ...head, owner: 'drb', request: 'call-2' },
    { ...head, owner: 'schedule', request: 'call-1' },
    { ...head, session: 'ses_b' as never, owner: 'drb', request: 'call-1' },
    { ...head, tenant: 't2', owner: 'drb', request: 'call-1' },
    { kind: 'workspace-tool-call', tenant: 't1', session: 'ses_a' as never, call: 'call-1' },
  ] as const
  expect(new Set([one, ...others.map(each => deriveSessionOperation(each))]).size).toBe(6)
})
