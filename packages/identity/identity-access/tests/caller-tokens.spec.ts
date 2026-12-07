import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { createAccessIdentity, createCallerTokens } from '@omne-harness/identity-access'
import { describe, expect, it } from 'vitest'
import { fixture, signUp, type Fixture } from './support.ts'

const KEY = new Uint8Array(32).fill(7)

async function world(f: Fixture = fixture(), key: () => Uint8Array | undefined = () => KEY) {
  const identity = createAccessIdentity({
    operations: f.operations,
    governance: f.governance,
    issuer: f.authority.issuer,
  })
  const tokens = createCallerTokens({
    verifier: f.authority.verifier,
    key,
    resume: identity.resumeLogin,
  })
  const alice = await signUp(f.operations, 'alice')
  const bob = await signUp(f.operations, 'bob')
  const loginOf = async (proof: string): Promise<LoginIdentity> => {
    const found = await identity.identifyLogin(proof)
    if (found.outcome !== 'identified') throw new Error('login not identified')
    return found.login
  }
  const principalOf = async (proof: string, tenant: string): Promise<Principal> => {
    const acting = await identity.actFor(await loginOf(proof), tenant)
    if (acting.outcome !== 'issued') throw new Error('principal not issued')
    return acting.principal
  }
  return { f, identity, tokens, alice, bob, loginOf, principalOf }
}

const tokenOf = (
  kept: Awaited<ReturnType<ReturnType<typeof createCallerTokens>['keep']>>,
): string => {
  if (kept.outcome !== 'kept') throw new Error(`not kept: ${kept.outcome}`)
  return kept.token
}

describe('caller tokens', () => {
  it('a principal the host issued for a login and tenant is kept, and its token stands for that login there', async () => {
    const w = await world()
    const principal = await w.principalOf(w.alice.proof, w.alice.tenantText)
    const token = tokenOf(await w.tokens.keep(principal, w.alice.tenantText))
    expect(await w.tokens.identify(token, w.alice.tenantText)).toEqual({
      outcome: 'identified',
      login: await w.loginOf(w.alice.proof),
    })
    const again = await w.identity.actFor(
      ((await w.tokens.identify(token, w.alice.tenantText)) as { login: LoginIdentity }).login,
      w.alice.tenantText,
    )
    expect(again.outcome).toBe('issued')
  })

  it('only a principal this host issued from a login, for the tenant asked, is kept', async () => {
    const w = await world()
    const principal = await w.principalOf(w.alice.proof, w.alice.tenantText)
    const acting = principal as unknown as ActingForTenantPrincipal
    const system = w.f.authority.issuer.issueSystem({ component: 'server-entry' })
    if ('failure' in system) throw new Error('system principal not issued')
    const otherWork = w.f.authority.issuer.issueActingForTenant({
      actor: acting.actor,
      tenant: acting.tenant,
      work: { owner: 'schedule', work: 'job-1' },
    })
    if ('failure' in otherWork) throw new Error('principal not issued')
    const otherActor = w.f.authority.issuer.issueSystem({ component: 'plugin-access' })
    if ('failure' in otherActor) throw new Error('system principal not issued')
    const fromElsewhere = w.f.authority.issuer.issueActingForTenant({
      actor: otherActor.ok,
      tenant: acting.tenant,
      work: acting.work,
    })
    if ('failure' in fromElsewhere) throw new Error('principal not issued')
    for (const [why, given, tenant] of [
      ['another tenant', principal, w.bob.tenantText],
      ['a copy the host never issued', { ...acting }, w.alice.tenantText],
      ['a system principal', system.ok, w.alice.tenantText],
      ['work that is not a login', otherWork.ok, w.alice.tenantText],
      ['an actor that is not the entry', fromElsewhere.ok, w.alice.tenantText],
      ['not a principal', 'alice', w.alice.tenantText],
    ] as const)
      expect(await w.tokens.keep(given, tenant), why).toEqual({ outcome: 'denied' })
  })

  it('a token changed in any part, read for another tenant, or sealed with another key is denied', async () => {
    const w = await world()
    const token = tokenOf(
      await w.tokens.keep(
        await w.principalOf(w.alice.proof, w.alice.tenantText),
        w.alice.tenantText,
      ),
    )
    const bobs = tokenOf(
      await w.tokens.keep(await w.principalOf(w.bob.proof, w.bob.tenantText), w.bob.tenantText),
    )
    const [version, payload, mac] = token.split('.') as [string, string, string]
    const flip = (text: string) => (text[0] === 'A' ? 'B' : 'A') + text.slice(1)
    const otherKey = createCallerTokens({
      verifier: w.f.authority.verifier,
      key: () => new Uint8Array(32).fill(8),
      resume: w.identity.resumeLogin,
    })
    for (const [why, given, tenant] of [
      ['another tenant', token, w.bob.tenantText],
      [
        'the payload of another token',
        `${version}.${bobs.split('.')[1]}.${mac}`,
        w.alice.tenantText,
      ],
      ['a changed payload', `${version}.${flip(payload)}.${mac}`, w.alice.tenantText],
      ['a changed seal', `${version}.${payload}.${flip(mac)}`, w.alice.tenantText],
      ['another version', `ct0.${payload}.${mac}`, w.alice.tenantText],
      ['not a token', 'proof-alice', w.alice.tenantText],
      ['an empty token', '', w.alice.tenantText],
    ] as const)
      expect(await w.tokens.identify(given, tenant), why).toEqual({ outcome: 'denied' })
    expect(await otherKey.identify(token, w.alice.tenantText)).toEqual({ outcome: 'denied' })
  })

  it('without the key, or when the verifier cannot answer, tokens are unavailable rather than refused', async () => {
    const f = fixture()
    const w = await world(f, () => undefined)
    const principal = await w.principalOf(w.alice.proof, w.alice.tenantText)
    expect(await w.tokens.keep(principal, w.alice.tenantText)).toEqual({
      outcome: 'basis-unavailable',
    })
    expect(await w.tokens.identify('ct1.e30.AA', w.alice.tenantText)).toEqual({
      outcome: 'basis-unavailable',
    })
    const silent = createCallerTokens({
      verifier: { verify: async () => ({ kind: 'unavailable', diagnostic: 'down' }) },
      key: () => KEY,
      resume: w.identity.resumeLogin,
    })
    const throwing = createCallerTokens({
      verifier: { verify: () => Promise.reject(new Error('down')) },
      key: () => KEY,
      resume: w.identity.resumeLogin,
    })
    expect(await silent.keep(principal, w.alice.tenantText)).toEqual({
      outcome: 'basis-unavailable',
    })
    expect(await throwing.keep(principal, w.alice.tenantText)).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('the token names no credential: the login proof is nowhere in it', async () => {
    const w = await world()
    const token = tokenOf(
      await w.tokens.keep(
        await w.principalOf(w.alice.proof, w.alice.tenantText),
        w.alice.tenantText,
      ),
    )
    const decoded = Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')
    expect(token).not.toContain(w.alice.proof)
    expect(decoded).not.toContain(w.alice.proof)
  })
})
