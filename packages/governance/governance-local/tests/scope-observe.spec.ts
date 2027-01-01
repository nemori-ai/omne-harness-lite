import { describe, expect, it } from 'vitest'
import type { ReadRequest, ReadResult, SqlStorage } from '@omne-harness/sql-contract'
import { observeGovernanceScope } from '../src/scope.ts'
import { scope } from './operation-world.ts'

const domain = {
  scope: { kind: 'tenant' as const, tenant: scope.tenantRef },
  transactionDomain: 'd',
}

function answering(output: unknown, kind: ReadResult['kind'] = 'read') {
  const asked: ReadRequest[] = []
  const storage = {
    read: async (request: ReadRequest) => {
      asked.push(request)
      return { kind, requestKey: request.requestKey, output } as unknown as ReadResult
    },
  } as unknown as SqlStorage
  return { asked, observed: () => observeGovernanceScope({ storage, domain, scope }) }
}

describe('the scope as another process left it', () => {
  it('reads the scope with the scope handler, in the domain it was given, and opens nothing', async () => {
    const { asked, observed } = answering({ scope, current: null })
    await observed()
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({
      domain,
      handler: 'governance.scope',
      protocol: 'governance-scope-read/1',
      input: scope,
    })
  })

  it('says under which epoch the scope is open', async () => {
    const current = { epoch: 'epoch-7', state: 'open' }
    expect(await answering({ scope, current }).observed()).toEqual({
      kind: 'open',
      epoch: 'epoch-7',
    })
  })

  it('says closed for a scope that is isolated or closed, and absent for one never opened', async () => {
    for (const state of ['isolated', 'closed'])
      expect(await answering({ scope, current: { epoch: 'epoch-7', state } }).observed()).toEqual({
        kind: 'closed',
      })
    expect(await answering({ scope, current: null }).observed()).toEqual({ kind: 'absent' })
  })

  it('says unavailable when the read failed, was about another scope, or is not what the handler writes', async () => {
    const unavailable = { kind: 'unavailable', reason: 'malformed' }
    expect(await answering(null, 'cancelled').observed()).toEqual({
      kind: 'unavailable',
      reason: 'cancelled',
    })
    const other = { ...scope, logicalServiceId: 'another-service' }
    expect(await answering({ scope: other, current: null }).observed()).toEqual(unavailable)
    expect(
      await answering({ scope, current: { epoch: 'epoch-7', state: 'half' } }).observed(),
    ).toEqual(unavailable)
    expect(await answering({ scope }).observed()).toEqual(unavailable)
  })
})
