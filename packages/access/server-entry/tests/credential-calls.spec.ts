import { describe, expect, it } from 'vitest'
import type { CredentialedCall } from '@omne-harness/access-cordis-contract'
import { createServerEntry, createStandaloneRegistry } from '../src/index.ts'
import { accessSide, PROOF, TENANT } from './support/access-kit.ts'

const TOKEN = `token-login-alice@${TENANT}`
const OTHER_TOKEN = `token-login-bob@${TENANT}`
import { baseConfig } from './support/entry.ts'

const NOTES = { name: 'notes', major: 1 } as const

function world() {
  const side = accessSide({}, () => undefined)
  const entry = createServerEntry({ config: baseConfig(), access: side.access })
  const ask = (over: Partial<CredentialedCall> = {}) =>
    entry.callWithToken({
      protocol: NOTES,
      operation: 'read-note',
      body: { noteId: 'n-1' },
      token: TOKEN,
      tenant: TENANT,
      id: 'call-1',
      ...over,
    })
  const leftAll = () => side.log.entries.every(entry => entry.left)
  return { side, entry, ask, leftAll }
}

describe('a caller kept as a token', () => {
  it('the principal the host issued for a login and tenant is sealed; any other principal is denied', async () => {
    const w = world()
    const login = w.side.accessIdentity.logins.get(PROOF)!
    const principal = w.side.accessIdentity.principalOf(login, TENANT)
    expect(await w.entry.keepCaller({ principal, tenant: TENANT })).toEqual({
      outcome: 'kept',
      token: TOKEN,
    })
    expect(await w.entry.keepCaller({ principal, tenant: 'tenant-other' })).toEqual({
      outcome: 'denied',
    })
    expect(await w.entry.keepCaller({ principal: { label: 'made-up' }, tenant: TENANT })).toEqual({
      outcome: 'denied',
    })
    w.side.accessIdentity.keepCaller = { kind: 'throw' }
    expect(await w.entry.keepCaller({ principal, tenant: TENANT })).toEqual({
      outcome: 'basis-unavailable',
    })
    expect(
      await createServerEntry({ config: baseConfig() }).keepCaller({ principal, tenant: TENANT }),
    ).toEqual({
      outcome: 'basis-unavailable',
    })
  })
})

describe('an operation done in process on a caller token', () => {
  it('a token acts for the tenant it was sealed for: the operation answers, with the principal signed for that tenant', async () => {
    const w = world()
    expect(await w.ask()).toEqual({
      kind: 'answered',
      outcome: 'succeeded',
      body: { noteId: 'n-1', title: 'first note' },
    })
    const login = w.side.accessIdentity.logins.get(PROOF)!
    const [read] = w.side.notes.calls
    expect(read?.call.principal).toBe(login)
    expect(read?.call.messageId).toBe('call-1')
    await w.ask({ operation: 'save-note', body: { noteId: 'n-1', title: 't' }, id: 'call-2' })
    expect(w.side.notes.calls[1]?.call.principal).toBe(
      w.side.accessIdentity.principalOf(login, TENANT),
    )
    expect(w.side.accessIdentity.calls).toContainEqual({
      method: 'identifyToken',
      token: TOKEN,
      tenant: TENANT,
    })
    expect(w.side.accessIdentity.calls.some(call => call.method === 'identifyLogin')).toBe(false)
    expect(w.side.accessIdentity.calls.some(call => call.method === 'resumeLogin')).toBe(false)
    expect(w.leftAll()).toBe(true)
  })

  it('a forged token, or one sealed for another tenant, is denied; an identity that cannot read now is unavailable; the handler is not called', async () => {
    const w = world()
    expect(await w.ask({ token: 'token-forged' })).toEqual({
      kind: 'answered',
      outcome: 'denied',
      body: undefined,
    })
    expect(await w.ask({ token: 'token-login-alice@tenant-other' })).toMatchObject({
      outcome: 'denied',
    })
    w.side.accessIdentity.identifyToken = { kind: 'answer', value: { outcome: 'denied' } }
    expect(await w.ask()).toMatchObject({ outcome: 'denied' })
    w.side.accessIdentity.identifyToken = {
      kind: 'answer',
      value: { outcome: 'basis-unavailable' },
    }
    expect(await w.ask()).toMatchObject({ outcome: 'basis-unavailable' })
    w.side.accessIdentity.identifyToken = { kind: 'throw' }
    expect(await w.ask()).toMatchObject({ outcome: 'basis-unavailable' })
    expect(w.side.notes.calls).toEqual([])
    expect(w.leftAll()).toBe(true)
  })

  it("a token whose login cannot act for the tenant it asks for is denied on the deployment's protocols", async () => {
    const w = world()
    w.side.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    expect(
      await w.ask({ operation: 'save-note', body: { noteId: 'n-1', title: 't' } }),
    ).toMatchObject({ outcome: 'denied' })
    expect(w.side.notes.calls).toEqual([])
  })

  it("a tenant's own protocol is reached in that tenant's scope only on a token that acts for it; any other answers not mounted", async () => {
    const side = accessSide({}, () => undefined)
    const deployment = createStandaloneRegistry()
    const asked: unknown[] = []
    const registry = {
      ...deployment,
      enter(
        key: Parameters<typeof deployment.enter>[0],
        name: string,
        scope: readonly string[] = [],
      ) {
        asked.push(scope)
        const own = scope.length === 2 && scope[0] === 'tenant' && scope[1] === TENANT
        return own ? side.access.registry.enter(key, name) : deployment.enter(key, name)
      },
    }
    const entry = createServerEntry({
      config: baseConfig(),
      access: { ...side.access, registry, tenantScope: (tenant: string) => ['tenant', tenant] },
    })
    const body = {
      protocol: NOTES,
      operation: 'read-note',
      body: { noteId: 'n-1' },
      tenant: TENANT,
    }
    expect(await entry.callWithToken({ ...body, token: TOKEN, id: 'c' })).toMatchObject({
      outcome: 'succeeded',
    })
    expect(asked).toEqual([[], ['tenant', TENANT]])
    expect(await entry.callWithToken({ ...body, token: 'token-forged', id: 'd' })).toEqual({
      kind: 'not-executed',
      reason: 'not-mounted',
    })
    side.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    expect(await entry.callWithToken({ ...body, token: OTHER_TOKEN, id: 'e' })).toEqual({
      kind: 'not-executed',
      reason: 'not-mounted',
    })
  })

  it('the token goes into no record the entry writes', async () => {
    const w = world()
    await w.ask()
    await w.ask({ token: 'token-forged' })
    expect(JSON.stringify(w.side.log.entries)).not.toContain(TOKEN)
    expect(JSON.stringify(w.side.log.entries)).not.toContain('token-forged')
  })

  it('without access the entry does nothing in process', async () => {
    const entry = createServerEntry({ config: baseConfig() })
    expect(
      await entry.callWithToken({
        protocol: NOTES,
        operation: 'read-note',
        body: {},
        token: TOKEN,
        tenant: TENANT,
        id: 'x',
      }),
    ).toEqual({ kind: 'not-executed', reason: 'unavailable' })
  })
})
