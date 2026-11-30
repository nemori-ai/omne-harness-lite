import { describe, expect, it } from 'vitest'
import type { TenantId as DrbTenantId } from '@omne-harness/drb-contract'
import {
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolInvocationRef,
} from '@omne-harness/tool-contract'
import {
  NO_ROUTE,
  NO_SYSTEM_READ,
  drbProgramCalls,
} from '../../../src/rows/drb-session/program-calls.ts'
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

  it('makes no call for an asker without its own calling, and cannot read which calls still run', async () => {
    const { calls } = port(null)
    expect(await calls.call(ASKER, { tool: 'Files', command: 'write' }, {})).toEqual({
      kind: 'unavailable',
      reason: NO_ROUTE,
    })
    expect(await calls.unsettled(ASKER.tenant, [REF])).toEqual({
      kind: 'unavailable',
      reason: NO_SYSTEM_READ,
    })
  })
})
