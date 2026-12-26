import { describe, expect, it } from 'vitest'
import type { TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import {
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolInvocationRef,
} from '@omne-harness/tool-contract'
import { NO_ROUTE, drbProgramCalls } from '../../../src/rows/drb-session/program-calls.ts'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const ok = <T>(read: { ok: T } | { failure: unknown }): T => {
  if (!('ok' in read)) throw new Error(JSON.stringify(read.failure))
  return read.ok
}
const REF = ok(
  encodeToolInvocationRef({
    tenant: TENANT,
    call: ok(decodeToolCallId('tcall_drb_test')),
    admission: ok(decodeToolOperationId('top_drb_test')),
  }),
)
const ASKER = { tenant: drbTenantOf(TENANT) as DrbTenantId, principal: 'the-asker' }

function port(answer: unknown) {
  const asked: unknown[] = []
  const calls = drbProgramCalls(() => ({
    async lookup(input: unknown) {
      asked.push(input)
      if (answer instanceof Error) throw answer
      return answer as never
    },
  }))
  return { calls, asked }
}

describe("DRB's program calls over the tool runtime", () => {
  it('reads the outcome of a call in the name of who asks: settled with its terminal and effect, or the phase it is in', async () => {
    const settled = port({
      ok: {
        kind: 'found',
        state: { phase: 'settled', terminal: { kind: 'returned' }, effect: 'none' },
      },
    })
    expect(await settled.calls.outcome(ASKER, REF)).toEqual({
      kind: 'read',
      value: { state: 'settled', terminal: { kind: 'returned' }, effect: 'none' },
    })
    expect(settled.asked).toEqual([{ principal: 'the-asker', tenant: TENANT, reference: REF }])
    const running = port({ ok: { kind: 'found', state: { phase: 'running' } } })
    expect(await running.calls.outcome(ASKER, REF)).toEqual({
      kind: 'read',
      value: { state: 'running' },
    })
  })

  it('asks as the tenant when the system asks, who has no principal of its own', async () => {
    const asked: unknown[] = []
    const calls = drbProgramCalls(
      () => ({
        async lookup(input: unknown) {
          asked.push(input)
          return { ok: { kind: 'not-accepted' } } as never
        },
      }),
      {
        call: async () => ({ kind: 'unavailable', reason: NO_ROUTE }),
        ofTenant: tenant => ({ for: tenant }),
      },
    )
    const system = { tenant: ASKER.tenant, principal: null }
    expect(await calls.unsettled(system, [REF])).toEqual({ kind: 'read', value: [] })
    expect(asked).toMatchObject([{ principal: { for: TENANT } }])
  })

  it('answers unavailable when the call cannot be read, never as nothing', async () => {
    expect(await port(new Error('away')).calls.outcome(ASKER, REF)).toEqual({
      kind: 'unavailable',
      reason: 'the tool runtime did not answer',
    })
    expect(await port({ failure: { kind: 'denied' } }).calls.outcome(ASKER, REF)).toEqual({
      kind: 'unavailable',
      reason: 'the tool runtime answered denied',
    })
    expect(await port(null).calls.outcome(ASKER, 'not-a-reference')).toEqual({
      kind: 'unavailable',
      reason: 'no call of this tenant is named so',
    })
  })

  it('makes no call for an asker without its own calling', async () => {
    const { calls } = port(null)
    const on = { drb: 'drb_1' as never }
    expect(await calls.call(ASKER, { tool: 'Files', command: 'write' }, {}, on)).toEqual({
      kind: 'unavailable',
      reason: NO_ROUTE,
    })
  })

  it('reads which calls still run in the name of who asks: a settled one and one never accepted are over', async () => {
    const found = (state: unknown) => ({ ok: { kind: 'found', state } })
    const settled = port(
      found({ phase: 'settled', terminal: { kind: 'returned' }, effect: 'none' }),
    )
    expect(await settled.calls.unsettled(ASKER, [REF])).toEqual({ kind: 'read', value: [] })
    expect(settled.asked).toEqual([{ principal: 'the-asker', tenant: TENANT, reference: REF }])
    const never = port({ ok: { kind: 'not-accepted' } })
    expect(await never.calls.unsettled(ASKER, [REF])).toEqual({ kind: 'read', value: [] })
    const running = port(found({ phase: 'running' }))
    expect(await running.calls.unsettled(ASKER, [REF, REF])).toEqual({ kind: 'read', value: [REF] })
    expect(await port(null).calls.unsettled(ASKER, [])).toEqual({ kind: 'read', value: [] })
  })

  it('answers unavailable for all of them when one call cannot be read', async () => {
    expect(await port({ failure: { kind: 'denied' } }).calls.unsettled(ASKER, [REF])).toEqual({
      kind: 'unavailable',
      reason: 'the tool runtime answered denied',
    })
    expect(await port(new Error('away')).calls.unsettled(ASKER, [REF])).toEqual({
      kind: 'unavailable',
      reason: 'the tool runtime did not answer',
    })
  })
})
