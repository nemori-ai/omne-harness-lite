import { Context } from '@deepseek-ai/cordis'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { AccessRegistryService } from '@omne-harness/access-cordis-contract/cordis'
import {
  DEFAULT_TEAM_MODEL,
  DEFAULT_TEAM_ROLES,
  type TenantStandingSource,
} from '@omne-harness/identity'
import {
  PrincipalVerifierService,
  TenantStandingSourceService,
  principalStandingKey,
} from '@omne-harness/identity/cordis'
import {
  identityAccessPlugin,
  PrincipalStandingProvider,
} from '@omne-harness/identity-access/cordis'
import { identityProtocol, type IdentityProtocol } from '@omne-harness/identity-protocol'
import { expect, it } from 'vitest'
import { fixture, signUp } from './support.ts'

const cordisEntry = await import('@omne-harness/identity-access/cordis')

class RecordingRegistry extends AccessRegistryService {
  readonly mounted: AccessContribution<IdentityProtocol>[] = []
  mount(contribution: never): void {
    this.ctx.effect(() => {
      this.mounted.push(contribution)
      return () => undefined
    }, 'test.mount')
  }
}

it('the cordis entry exports the identity/v1 access plugin and the provider of principalStanding', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis).sort()).toEqual(['PrincipalStandingProvider', 'identityAccessPlugin'])
})

it('provides principalStanding, asks the verifier and the standing on every call, and answers unavailable while either is absent', async () => {
  const f = fixture()
  const alice = await signUp(f.operations, 'alice')
  const authority = f.authority
  const evidence = { record: 'membership', revision: '1' }
  let member = true
  class Standing extends TenantStandingSourceService {
    readonly read: TenantStandingSource['read'] = async () =>
      member
        ? {
            kind: 'member',
            role: { model: DEFAULT_TEAM_MODEL, role: DEFAULT_TEAM_ROLES.member },
            qualifications: [],
            evidence,
          }
        : { kind: 'not-member', evidence }
  }
  class Verifier extends PrincipalVerifierService {
    readonly verify = authority.verifier.verify
  }
  const actor = authority.issuer.issueSystem({ component: 'cordis-entry-test' })
  if (!('ok' in actor)) throw new Error('fixture actor not issued')
  const principal = authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant: alice.tenant,
    work: { owner: 'cordis-entry-test', work: 'w-1' },
  })
  if (!('ok' in principal)) throw new Error('fixture principal not issued')
  const input = { principal: principal.ok, tenant: alice.tenantText }

  const root = new Context()
  await root.plugin(PrincipalStandingProvider)
  const provided = root.get(principalStandingKey)
  if (provided === undefined) throw new Error('principalStanding not provided')
  expect(await provided.read(input)).toEqual({ kind: 'unavailable' })
  const standing = await root.plugin(ctx => {
    new Standing(ctx)
  })
  expect(await provided.read(input)).toEqual({ kind: 'unavailable' })
  const verifier = await root.plugin(ctx => {
    new Verifier(ctx)
  })
  expect(await provided.read(input)).toEqual({ kind: 'member' })
  member = false
  expect(await provided.read(input)).toEqual({ kind: 'not-member' })
  await standing.dispose()
  expect(await provided.read(input)).toEqual({ kind: 'unavailable' })
  await verifier.dispose()
})

it('mounts every identity/v1 operation, and answers basis-unavailable without identity', async () => {
  const root = new Context()
  await root.plugin(RecordingRegistry)
  await root.plugin(identityAccessPlugin)
  const registry = root.get('accessRegistry') as unknown as RecordingRegistry
  expect(registry.mounted).toHaveLength(1)
  const contribution = registry.mounted[0]
  if (contribution === undefined) return
  expect(contribution.protocol).toBe(identityProtocol)
  expect(Object.keys(contribution.operations).sort()).toEqual(
    Object.keys(identityProtocol.operations).sort(),
  )
  const answer = await contribution.operations['register-and-activate'](
    { principal: undefined, messageId: 'm-1', signal: new AbortController().signal },
    { loginIdentifier: 'alice', credential: 'secret' },
  )
  expect(answer).toEqual({ outcome: 'basis-unavailable' })
})
