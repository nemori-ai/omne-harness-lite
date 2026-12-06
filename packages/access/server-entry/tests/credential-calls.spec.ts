import { describe, expect, it } from 'vitest'
import type { CredentialedCall } from '@omne-harness/access-cordis-contract'
import { createServerEntry, createStandaloneRegistry } from '../src/index.ts'
import { accessSide, OTHER_PROOF, PROOF, TENANT } from './support/access-kit.ts'
import { baseConfig } from './support/entry.ts'

const NOTES = { name: 'notes', major: 1 } as const

function world() {
  const side = accessSide({}, () => undefined)
  const entry = createServerEntry({ config: baseConfig(), access: side.access })
  const ask = (over: Partial<CredentialedCall> = {}) =>
    entry.callWithProof({
      protocol: NOTES,
      operation: 'read-note',
      body: { noteId: 'n-1' },
      proof: PROOF,
      tenant: TENANT,
      id: 'call-1',
      ...over,
    })
  const leftAll = () => side.log.entries.every(entry => entry.left)
  return { side, entry, ask, leftAll }
}

describe('an operation done in process on a login proof', () => {
  it('a valid proof acts for the tenant: the operation answers, with the principal signed for that tenant', async () => {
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
    expect(w.side.accessIdentity.calls).toContainEqual({ method: 'identifyLogin', proof: PROOF })
    expect(w.side.accessIdentity.calls.some(call => call.method === 'resumeLogin')).toBe(false)
    expect(w.leftAll()).toBe(true)
  })

  it('a forged or revoked proof is denied; an identity that cannot read now is unavailable; the handler is not called', async () => {
    const w = world()
    expect(await w.ask({ proof: 'proof-forged' })).toEqual({
      kind: 'answered',
      outcome: 'denied',
      body: undefined,
    })
    w.side.accessIdentity.identifyLogin = { kind: 'answer', value: { outcome: 'denied' } }
    expect(await w.ask()).toMatchObject({ outcome: 'denied' })
    w.side.accessIdentity.identifyLogin = {
      kind: 'answer',
      value: { outcome: 'basis-unavailable' },
    }
    expect(await w.ask()).toMatchObject({ outcome: 'basis-unavailable' })
    w.side.accessIdentity.identifyLogin = { kind: 'throw' }
    expect(await w.ask()).toMatchObject({ outcome: 'basis-unavailable' })
    expect(w.side.notes.calls).toEqual([])
    expect(w.leftAll()).toBe(true)
  })

  it("a proof whose login cannot act for the tenant it asks for is denied on the deployment's protocols", async () => {
    const w = world()
    w.side.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    expect(
      await w.ask({ operation: 'save-note', body: { noteId: 'n-1', title: 't' } }),
    ).toMatchObject({ outcome: 'denied' })
    expect(w.side.notes.calls).toEqual([])
  })

  it("a tenant's own protocol is reached in that tenant's scope only on a proof that acts for it; any other answers not mounted", async () => {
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
    expect(await entry.callWithProof({ ...body, proof: PROOF, id: 'c' })).toMatchObject({
      outcome: 'succeeded',
    })
    expect(asked).toEqual([[], ['tenant', TENANT]])
    expect(await entry.callWithProof({ ...body, proof: 'proof-forged', id: 'd' })).toEqual({
      kind: 'not-executed',
      reason: 'not-mounted',
    })
    side.accessIdentity.actFor = { kind: 'answer', value: { outcome: 'denied' } }
    expect(await entry.callWithProof({ ...body, proof: OTHER_PROOF, id: 'e' })).toEqual({
      kind: 'not-executed',
      reason: 'not-mounted',
    })
  })

  it('the proof goes into no record the entry writes', async () => {
    const w = world()
    await w.ask()
    await w.ask({ proof: 'proof-forged' })
    expect(JSON.stringify(w.side.log.entries)).not.toContain(PROOF)
    expect(JSON.stringify(w.side.log.entries)).not.toContain('proof-forged')
  })

  it('without access the entry does nothing in process', async () => {
    const entry = createServerEntry({ config: baseConfig() })
    expect(
      await entry.callWithProof({
        protocol: NOTES,
        operation: 'read-note',
        body: {},
        proof: PROOF,
        tenant: TENANT,
        id: 'x',
      }),
    ).toEqual({ kind: 'not-executed', reason: 'unavailable' })
  })
})
