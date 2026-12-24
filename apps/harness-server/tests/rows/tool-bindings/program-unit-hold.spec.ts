import { expect, it, vi } from 'vitest'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { sessionUnitHeld } from '../../../src/rows/session-storage/unit-holds.ts'
import { holdingSessionUnit } from '../../../src/rows/tool-bindings/program-unit-hold.ts'
import { TENANT_A } from '../storage/fixtures/tree.ts'

const tenantText = (() => {
  const encoded = tenantCodec.encode(TENANT_A)
  if (!encoded.ok) throw new Error('the tenant of the fixture does not encode')
  return encoded.value
})()

const workPrincipal = (session: string) => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: 'sessionWorkPrincipals' },
  work: { owner: 'session', work: session },
  tenant: TENANT_A,
})

const verifierOf = (principal: unknown) =>
  (() => ({ verify: async () => ({ kind: 'verified', principal }) })) as unknown as () =>
    | PrincipalVerifier
    | undefined

function scopeOf(finish: ToolExecutionScope['finish']): ToolExecutionScope {
  return { context: {}, limits: {}, finish } as unknown as ToolExecutionScope
}

const held = (session: string) => sessionUnitHeld({ tenant: tenantText, session })

it('the unit of the session of a program is held from the binding until the execution finishes', async () => {
  const principal = workPrincipal('program-held')
  const inner = vi.fn(async () => {
    expect(held('program-held')).toBe(true)
    return succeed(undefined)
  })
  const scope = holdingSessionUnit(
    verifierOf(principal),
    { principal, tenant: TENANT_A },
    scopeOf(inner),
  )
  await vi.waitFor(() => expect(held('program-held')).toBe(true))
  expect(await scope.finish('returned')).toEqual(succeed(undefined))
  expect(held('program-held')).toBe(false)
  await scope.finish('returned')
  expect(inner).toHaveBeenCalledTimes(1)
})

it('the hold is given back when the execution failed, and when finishing it threw', async () => {
  const principal = workPrincipal('program-failed')
  const failed = holdingSessionUnit(
    verifierOf(principal),
    { principal, tenant: TENANT_A },
    scopeOf(async () => fail({ kind: 'unavailable', owner: 'test', diagnostic: 'no' }) as never),
  )
  await vi.waitFor(() => expect(held('program-failed')).toBe(true))
  await failed.finish('failed')
  expect(held('program-failed')).toBe(false)

  const threw = holdingSessionUnit(
    verifierOf(principal),
    { principal, tenant: TENANT_A },
    scopeOf(async () => {
      throw new Error('finish broke')
    }),
  )
  await vi.waitFor(() => expect(held('program-failed')).toBe(true))
  await expect(threw.finish('failed')).rejects.toThrow('finish broke')
  expect(held('program-failed')).toBe(false)
})

it('an execution that finishes before its principal is verified still gives the hold back', async () => {
  const principal = workPrincipal('program-fast')
  const scope = holdingSessionUnit(
    verifierOf(principal),
    { principal, tenant: TENANT_A },
    scopeOf(async () => succeed(undefined)),
  )
  await scope.finish('returned')
  expect(held('program-fast')).toBe(false)
})

it('a call that is not the work of a session holds no unit', async () => {
  const person = {
    kind: 'acting-for-tenant',
    actor: { kind: 'system', component: 'login' },
    work: { owner: 'login', work: 'l1' },
    tenant: TENANT_A,
  }
  const hold = vi.fn(() => () => undefined)
  const scope = holdingSessionUnit(
    verifierOf(person),
    { principal: person, tenant: TENANT_A },
    scopeOf(async () => succeed(undefined)),
    hold,
  )
  await scope.finish('returned')
  expect(hold).not.toHaveBeenCalled()
  const absent = holdingSessionUnit(
    () => undefined,
    { principal: person, tenant: TENANT_A },
    scopeOf(async () => succeed(undefined)),
    hold,
  )
  await absent.finish('returned')
  expect(hold).not.toHaveBeenCalled()
})
