import { describe, expect, it, vi } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type {
  ReleaseToolCaller,
  ReleaseToolIdentity,
} from '../../../src/rows/tool-runtime/access.ts'
import { createReleaseEnvironment } from '../../../src/rows/tool-runtime/environment.ts'
import { toolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')

function environmentOver(verdict: ReleaseToolCaller) {
  const warn = vi.fn()
  const identity = { caller: async () => verdict } as unknown as ReleaseToolIdentity
  const holder = toolRuntimeHolder({ root: {} } as unknown as Context)
  const { input } = createReleaseEnvironment(holder, identity, {
    workspaces: () => undefined,
    commitAttempts: 1,
    schemaProvider: () => null,
    warn,
  })
  const access = { principal: {}, tenant: TENANT, origin: 'origin-1' }
  return {
    warn,
    authorize: () =>
      input.plan.guard.authorize('files', 'read', {
        requestId: 'r-1',
        access: { principal: access.principal, tenant: TENANT },
        origin: access.origin,
        path: '/unused/a',
      } as never),
    name: () =>
      input.naming.name({
        ...access,
        binding: {},
        operation: 'read',
        path: 'a',
        role: 'object',
      } as never),
  }
}

describe('a session work principal that the verifier cannot answer for', () => {
  const unreadable: ReleaseToolCaller = { kind: 'unavailable', diagnostic: 'verifier down' }

  it('is unavailable, not notAuthorized, for the facility guard, with a warning', async () => {
    const world = environmentOver(unreadable)
    expect(await world.authorize()).toBe('unavailable')
    expect(world.warn).toHaveBeenCalledTimes(1)
    expect(world.warn.mock.calls[0]?.[0]).toContain('verifier down')
  })

  it('is unavailable, not denied, for the host object naming, with a warning', async () => {
    const world = environmentOver(unreadable)
    expect(await world.name()).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(world.warn).toHaveBeenCalledTimes(1)
    expect(world.warn.mock.calls[0]?.[0]).toContain('verifier down')
  })

  it('stays a refusal, without a warning, when the principal was checked and is not a session work principal', async () => {
    const world = environmentOver({ kind: 'denied' })
    expect(await world.authorize()).toBe('notAuthorized')
    expect(await world.name()).toMatchObject({ failure: { kind: 'denied' } })
    expect(world.warn).not.toHaveBeenCalled()
  })
})

describe('the call of a person whose origin no binding fenced', () => {
  it('is refused by the facility guard and the naming, without a warning', async () => {
    const world = environmentOver({ kind: 'person', tenant: TENANT, account: 'acc' })
    expect(await world.authorize()).toBe('notAuthorized')
    expect(await world.name()).toMatchObject({ failure: { kind: 'denied' } })
    expect(world.warn).not.toHaveBeenCalled()
  })
})
