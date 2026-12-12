import { describe, expect, it } from 'vitest'
import { previousModelOf } from '../src/previous-model.js'
import { assemble, fixture } from './fixtures.js'

describe('the model of the call a request continues', () => {
  async function inputOf() {
    const f = fixture()
    const first = await assemble(f.input, f.ports, f.policies)
    if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
    const tenant = f.input.identity.access.tenant
    const call = { tenant, call: 'call_before' }
    const adopted = { call, coverage: first.candidate.coverage }
    return { input: { ...f.input, adopted } as never, call, coverage: first.candidate.coverage }
  }

  it('is what the record of this tenant tells: the call, its profile, and what the request went out with', async () => {
    const { input, coverage } = await inputOf()
    expect(previousModelOf(input)).toEqual({
      call: 'call_before',
      profile: coverage.model.profile,
      ...coverage.model.sent,
    })
  })

  it('is none where no call is continued, and none where the call is of another tenant', async () => {
    const { input, call } = await inputOf()
    const given = input as { adopted: object }
    expect(previousModelOf({ ...given, adopted: null } as never)).toBeNull()
    const other = { ...given.adopted, call: { ...call, tenant: 'tenant:another' } }
    expect(previousModelOf({ ...given, adopted: other } as never)).toBeNull()
  })
})
