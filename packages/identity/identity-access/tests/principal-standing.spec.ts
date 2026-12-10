import type { PrincipalVerifier } from '@omne-harness/identity'
import { principalStandingOf } from '@omne-harness/identity-access'
import type { TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { fixture, signUp, type Fixture } from './support.ts'

function actingFor(f: Fixture, tenant: TenantId): unknown {
  const actor = f.authority.issuer.issueSystem({ component: 'principal-standing-test' })
  if (!('ok' in actor)) throw new Error('fixture actor not issued')
  const issued = f.authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant,
    work: { owner: 'principal-standing-test', work: 'w-1' },
  })
  if (!('ok' in issued)) throw new Error('fixture principal not issued')
  return issued.ok
}

async function world(
  options: Readonly<{
    verifier?: Pick<PrincipalVerifier, 'verify'> | null
    standing?: null
  }> = {},
) {
  const f = fixture()
  const alice = await signUp(f.operations, 'alice')
  const bob = await signUp(f.operations, 'bob')
  const verified: unknown[] = []
  const verifier = options.verifier === undefined ? f.authority.verifier : options.verifier
  const standing = principalStandingOf({
    verifier: () =>
      verifier === null
        ? undefined
        : {
            verify: value => {
              verified.push(value)
              return verifier.verify(value)
            },
          },
    standing: () => (options.standing === null ? undefined : f.standing.source),
  })
  return { f, alice, bob, standing, verified }
}

describe('the standing of a principal (identity 「主体的资格」)', () => {
  it('answers member, and nothing but the kind, when the principal acts for the tenant asked and the tenant answers member', async () => {
    const { f, alice, standing } = await world()
    const answer = await standing.read({
      principal: actingFor(f, alice.tenant),
      tenant: alice.tenantText,
    })
    expect(answer).toEqual({ kind: 'member' })
    expect(f.standing.asked).toEqual([alice.tenant])
  })

  it('answers not-member when the tenant answers not-member', async () => {
    const { f, alice, standing } = await world()
    f.standing.answer('not-member')
    const answer = await standing.read({
      principal: actingFor(f, alice.tenant),
      tenant: alice.tenantText,
    })
    expect(answer).toEqual({ kind: 'not-member' })
  })

  it('reads again on every call: a member removed between two reads is not a member on the second', async () => {
    const { f, alice, standing } = await world()
    const input = { principal: actingFor(f, alice.tenant), tenant: alice.tenantText }
    expect(await standing.read(input)).toEqual({ kind: 'member' })
    f.standing.answer('not-member')
    expect(await standing.read(input)).toEqual({ kind: 'not-member' })
    expect(f.standing.asked).toHaveLength(2)
  })

  it('answers not-member for a tenant text that does not parse, before asking the verifier or the standing', async () => {
    const { f, alice, standing, verified } = await world()
    const answer = await standing.read({
      principal: actingFor(f, alice.tenant),
      tenant: 'not-a-tenant',
    })
    expect(answer).toEqual({ kind: 'not-member' })
    expect(verified).toEqual([])
    expect(f.standing.asked).toEqual([])
  })

  it('answers not-member for a principal the verifier rejects: a look-alike this process never issued', async () => {
    const { f, alice, standing } = await world()
    const forged = {
      kind: 'acting-for-tenant',
      actor: { kind: 'system', component: 'forger' },
      tenant: alice.tenant,
      work: { owner: 'forger', work: 'w-1' },
    }
    const answer = await standing.read({ principal: forged, tenant: alice.tenantText })
    expect(answer).toEqual({ kind: 'not-member' })
    expect(f.standing.asked).toEqual([])
  })

  it('answers not-member for a principal that does not act for a tenant', async () => {
    const { f, alice, standing } = await world()
    const system = f.authority.issuer.issueSystem({ component: 'principal-standing-test' })
    if (!('ok' in system)) throw new Error('fixture system principal not issued')
    const answer = await standing.read({ principal: system.ok, tenant: alice.tenantText })
    expect(answer).toEqual({ kind: 'not-member' })
    expect(f.standing.asked).toEqual([])
  })

  it('answers not-member when the principal acts for another tenant than the one asked', async () => {
    const { f, alice, bob, standing } = await world()
    const answer = await standing.read({
      principal: actingFor(f, bob.tenant),
      tenant: alice.tenantText,
    })
    expect(answer).toEqual({ kind: 'not-member' })
    expect(f.standing.asked).toEqual([])
  })

  it('answers unavailable when the verifier cannot answer or throws', async () => {
    for (const verify of [
      async () => ({ kind: 'unavailable' as const, diagnostic: 'fixture' }),
      async () => {
        throw new Error('verifier down')
      },
    ]) {
      const { f, alice, standing } = await world({ verifier: { verify } })
      const answer = await standing.read({
        principal: actingFor(f, alice.tenant),
        tenant: alice.tenantText,
      })
      expect(answer).toEqual({ kind: 'unavailable' })
    }
  })

  it('answers unavailable while the verifier or the standing is not there', async () => {
    for (const options of [{ verifier: null }, { standing: null }] as const) {
      const { f, alice, standing } = await world(options)
      const answer = await standing.read({
        principal: actingFor(f, alice.tenant),
        tenant: alice.tenantText,
      })
      expect(answer).toEqual({ kind: 'unavailable' })
    }
  })

  it('answers unavailable when the standing cannot be read or throws', async () => {
    for (const next of ['unavailable', 'throws'] as const) {
      const { f, alice, standing } = await world()
      f.standing.answer(next)
      const answer = await standing.read({
        principal: actingFor(f, alice.tenant),
        tenant: alice.tenantText,
      })
      expect(answer).toEqual({ kind: 'unavailable' })
    }
  })
})
