import { describe, expect, it } from 'vitest'
import type { PrincipalIssuer, PrincipalVerifier } from '@omne-harness/identity'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import type { ConsumerRef } from '@omne-harness/tool-contract'
import { personCallIssuerOf, sessionWorkIssuerOf } from '../../../src/entry/principals.ts'
import { releasePermitRequirements } from '../../../src/rows/tool-runtime/bundle.ts'
import type { ToolRuntimeHolder } from '../../../src/rows/tool-runtime/holder.ts'
import {
  createReleaseToolIdentity,
  releasePrincipalCodec,
} from '../../../src/rows/tool-runtime/access.ts'
import {
  accountTextOf,
  PERSON_CALL_CONSUMER,
  PERSON_CALLS_OWNER,
} from '../../../src/rows/tool-runtime/person-call.ts'
import { fixtureTenant, okOf } from '../../entry/support.ts'
import { releaseFixture } from '../tool-host/support.ts'

const TENANT_A = fixtureTenant('a')
const TENANT_B = fixtureTenant('b')
const AGENT_ACTION = {
  owner: '@omne-harness/agent',
  work: 'exec-access',
  position: 'p-1',
  purpose: 'action',
} as unknown as ConsumerRef
function holderOf(verifier: () => PrincipalVerifier | undefined): ToolRuntimeHolder {
  return {
    workPrincipals: () => undefined,
    verifier,
    standing: () => undefined,
  } as unknown as ToolRuntimeHolder
}

async function world() {
  const fixture = await releaseFixture()
  const issue = sessionWorkIssuerOf(fixture.env)
  return {
    fixture,
    holder: holderOf(() => fixture.root.get(principalVerifierKey)),
    principalA: okOf(issue({ tenant: TENANT_A, session: 'ses-a' }), 'issue A'),
    principalB: okOf(issue({ tenant: TENANT_B, session: 'ses-b' }), 'issue B'),
  }
}

describe('release Tool source authority', () => {
  it('allows a verified session work principal of the tenant for the Agent action consumer', async () => {
    const { holder, principalA } = await world()
    const { sourceAuthority } = createReleaseToolIdentity(holder)
    expect(
      await sourceAuthority.qualify({
        principal: principalA,
        tenant: TENANT_A,
        consumer: AGENT_ACTION,
      }),
    ).toEqual({ kind: 'allowed' })
  })

  it('denies a verified principal of another tenant', async () => {
    const { holder, principalB } = await world()
    const { sourceAuthority } = createReleaseToolIdentity(holder)
    expect(
      await sourceAuthority.qualify({
        principal: principalB,
        tenant: TENANT_A,
        consumer: AGENT_ACTION,
      }),
    ).toEqual({ kind: 'denied', reason: 'foreign-tenant' })
  })

  it('refuses a verified principal that names a session but was issued for another component (N3)', async () => {
    const { fixture, holder } = await world()
    const issuer = fixture.env
      .readTrusted(principalIssuerKey)
      .get(principalIssuerKey) as PrincipalIssuer
    const actor = okOf(issuer.issueSystem({ component: 'notSessionWork' }), 'actor')
    const other = okOf(
      issuer.issueActingForTenant({
        actor,
        tenant: TENANT_A,
        work: { owner: 'session', work: 'ses-a' },
      }),
      'principal',
    )
    const identity = createReleaseToolIdentity(holder)
    expect(
      await identity.sourceAuthority.qualify({
        principal: other,
        tenant: TENANT_A,
        consumer: AGENT_ACTION,
      }),
    ).toEqual({ kind: 'denied', reason: 'not-a-session-work-principal' })
    expect(await identity.subjects.project(other)).toMatchObject({ failure: { kind: 'denied' } })
    expect(await identity.sessionOf(other, TENANT_A)).toBeUndefined()
  })

  it('denies a consumer that is not the Agent action position', async () => {
    const { holder, principalA } = await world()
    const { sourceAuthority } = createReleaseToolIdentity(holder)
    expect(
      await sourceAuthority.qualify({
        principal: principalA,
        tenant: TENANT_A,
        consumer: { ...AGENT_ACTION, purpose: 'observe' } as ConsumerRef,
      }),
    ).toEqual({ kind: 'denied', reason: 'not-an-agent-action-consumer' })
  })

  it('answers unavailable when the principal verifier is absent', async () => {
    const { principalA } = await world()
    const { sourceAuthority } = createReleaseToolIdentity(holderOf(() => undefined))
    expect(
      await sourceAuthority.qualify({
        principal: principalA,
        tenant: TENANT_A,
        consumer: AGENT_ACTION,
      }),
    ).toMatchObject({ kind: 'unavailable' })
  })
})

const ACCOUNT_A = accountTextOf(TENANT_A)!
const personConsumer = (work: string) =>
  ({ ...PERSON_CALL_CONSUMER, work, position: 'p-1' }) as unknown as ConsumerRef

async function people() {
  const base = await world()
  const issue = personCallIssuerOf(base.fixture.env)
  const personA = issue(TENANT_A)
  const personB = issue(TENANT_B)
  if (personA === undefined || personB === undefined) throw new Error('no person call principal')
  return { ...base, personA, personB }
}

describe('release Tool source authority for the call of a person (806)', () => {
  it('allows a person call of the tenant only for its own person-call consumer', async () => {
    const { holder, personA, personB, principalA } = await people()
    const { sourceAuthority } = createReleaseToolIdentity(holder)
    const ask = (principal: unknown, consumer: ConsumerRef) =>
      sourceAuthority.qualify({ principal, tenant: TENANT_A, consumer })
    const issuer = (await world()).fixture.env
      .readTrusted(principalIssuerKey)
      .get(principalIssuerKey) as PrincipalIssuer
    const forger = okOf(issuer.issueSystem({ component: 'notPersonCalls' }), 'actor')
    const forged = okOf(
      issuer.issueActingForTenant({
        actor: forger,
        tenant: TENANT_A,
        work: { owner: PERSON_CALLS_OWNER, work: ACCOUNT_A },
      }),
      'forged',
    )
    expect({
      own: await ask(personA, personConsumer(ACCOUNT_A)),
      agentConsumer: await ask(personA, AGENT_ACTION),
      otherAccount: await ask(personA, personConsumer(accountTextOf(TENANT_B)!)),
      sessionAsPerson: await ask(principalA, personConsumer(ACCOUNT_A)),
      foreign: await ask(personB, personConsumer(accountTextOf(TENANT_B)!)),
      forged: await ask(forged, personConsumer(ACCOUNT_A)),
    }).toEqual({
      own: { kind: 'allowed' },
      agentConsumer: { kind: 'denied', reason: 'not-a-person-call-consumer' },
      otherAccount: { kind: 'denied', reason: 'not-a-person-call-consumer' },
      sessionAsPerson: { kind: 'denied', reason: 'not-an-agent-action-consumer' },
      foreign: { kind: 'denied', reason: 'foreign-tenant' },
      forged: { kind: 'denied', reason: 'not-a-session-work-principal' },
    })
  })

  it('keeps a person call in a source as the person of its account, and matches only that one again', async () => {
    const { holder, personA, principalA } = await people()
    const { sourceAuthority, caller } = createReleaseToolIdentity(holder)
    const kept = releasePrincipalCodec.encode(personA)
    expect(kept).toEqual({
      kind: 'acting-for-tenant',
      actor: { kind: 'system', component: 'personCalls' },
      work: { owner: PERSON_CALLS_OWNER, work: ACCOUNT_A },
      tenant: {
        name: 'TenantId',
        organization: { name: 'OrganizationId', text: TENANT_A.organization.text },
        account: { name: 'AccountId', text: TENANT_A.account.text },
      },
    })
    expect({
      same: await sourceAuthority.samePrincipal({ current: personA, original: kept }),
      session: await sourceAuthority.samePrincipal({ current: principalA, original: kept }),
      caller: await caller(personA, TENANT_A),
      otherTenant: await caller(personA, TENANT_B),
    }).toEqual({
      same: { kind: 'allowed' },
      session: { kind: 'denied', reason: 'different-original-subject' },
      caller: { kind: 'person', tenant: TENANT_A, account: ACCOUNT_A },
      otherTenant: { kind: 'denied' },
    })
    expect(() => releasePrincipalCodec.encode({ kind: 'system', component: 'x' })).toThrow(
      TypeError,
    )
  })
})

describe('the control subject of a person call and its recovery (806)', () => {
  it('projects a person call as the person of its account and issues it again for that account only', async () => {
    const { fixture, personA } = await people()
    const issue = personCallIssuerOf(fixture.env)
    const holder = {
      ...holderOf(() => fixture.root.get(principalVerifierKey)),
      personCalls: issue,
    } as unknown as ToolRuntimeHolder
    const { subjects } = createReleaseToolIdentity(holder)
    const absent = createReleaseToolIdentity({
      ...holder,
      personCalls: () => undefined,
    } as unknown as ToolRuntimeHolder).subjects
    const again = await subjects.resolvePersonCall!({ tenant: TENANT_A, account: ACCOUNT_A })
    expect({
      projected: await subjects.project(personA),
      again: 'ok' in again ? await subjects.project(again.ok) : again,
      otherAccount: await subjects.resolvePersonCall!({
        tenant: TENANT_A,
        account: accountTextOf(TENANT_B)!,
      }),
      absent: await absent.resolvePersonCall!({ tenant: TENANT_A, account: ACCOUNT_A }),
    }).toEqual({
      projected: {
        ok: {
          tenant: TENANT_A,
          kind: 'acting-for-tenant',
          actor: { component: 'personCalls' },
          work: { owner: PERSON_CALLS_OWNER, work: ACCOUNT_A },
        },
      },
      again: {
        ok: {
          tenant: TENANT_A,
          kind: 'acting-for-tenant',
          actor: { component: 'personCalls' },
          work: { owner: PERSON_CALLS_OWNER, work: ACCOUNT_A },
        },
      },
      otherAccount: { failure: { kind: 'denied', action: 'tool-person-call' } },
      absent: {
        failure: {
          kind: 'unavailable',
          dependency: 'personCalls',
          diagnostic: 'the person call principal was not issued',
        },
      },
    })
  })
})

describe('the permit requirement of a call a person makes (806)', () => {
  it('needs no permit for a person call of the tenant, as for the work of a session, and none for others', async () => {
    const { fixture, holder, personA, personB, principalA } = await people()
    const permits = releasePermitRequirements(fixture.root, createReleaseToolIdentity(holder))
    const definition = { name: 'Files', adoption: { owner: 'x', name: 'Files', revision: '1' } }
    const check = async (principal: unknown) => {
      const answer = await permits.check({
        principal,
        tenant: TENANT_A,
        call: 'tc_person',
        request: { availability: { kind: 'available', layer: { kind: 'official' }, definition } },
      } as never)
      return answer.kind === 'not-required' ? answer.kind : answer
    }
    expect({
      person: await check(personA),
      session: await check(principalA),
      otherTenant: await check(personB),
    }).toEqual({
      person: 'not-required',
      session: 'not-required',
      otherTenant: {
        kind: 'unavailable',
        diagnostic: 'not a session work principal of the tenant',
      },
    })
  })
})
