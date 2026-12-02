import { referenceAdmissionCheck } from '@omne-harness/authorization'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import { canonicalDigest, type AccessVerdict, type ToolInvokeAuthority } from '@omne-harness/tool'
import type {
  LocalToolControlSubject,
  PrincipalCodec,
  PrincipalJson,
  ToolHostAccess,
} from '@omne-harness/tool-host-local'
import type { LocalToolRuntimeInput } from '@omne-harness/tool-host-local/cordis'
import type { ConsumerRef } from '@omne-harness/tool-contract'
import { SESSION_WORK_OWNER } from '../authorization/principals.ts'
import { createToolAccessGuard, createToolAccountsGuard } from '../authorization/tool-access.ts'
import type { ToolRuntimeHolder } from './holder.ts'
import {
  PERSON_CALL_CONSUMER,
  PERSON_CALLS_COMPONENT,
  PERSON_CALLS_OWNER,
  personCallOf,
  verifyPersonCall,
} from './person-call.ts'
import {
  SESSION_WORK_COMPONENT,
  sessionWorkOf,
  verifySessionWork,
  type VerifiedSessionWork,
} from './session-work.ts'

export const AGENT_CONSUMER_OWNER = '@omne-harness/agent'
export const AGENT_CONSUMER_PURPOSE = 'action'
const deniedSubject = () => fail({ kind: 'denied' as const, action: 'tool-subject' })
const unavailableSubject = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: 'principalVerifier', diagnostic })

function identityPorts(holder: ToolRuntimeHolder) {
  const verifier: PrincipalVerifier = {
    verify: value => {
      const current = holder.verifier()
      return current === undefined
        ? Promise.resolve({ kind: 'unavailable' as const, diagnostic: 'principal verifier absent' })
        : current.verify(value)
    },
  }
  const standing: TenantStandingSource = {
    read: input => {
      const current = holder.standing()
      if (current === undefined) throw new Error('tenant standing is not installed')
      return current.read(input)
    },
  }
  return { verifier, standing }
}

async function projectWith(
  verifier: PrincipalVerifier,
  principal: unknown,
): ReturnType<LocalToolRuntimeInput['subjects']['project']> {
  const verdict = await callerWith(verifier, principal)
  if (verdict.kind === 'unavailable') return unavailableSubject(verdict.diagnostic)
  if (verdict.kind === 'denied') return deniedSubject()
  const subject: LocalToolControlSubject =
    verdict.kind === 'session'
      ? {
          tenant: verdict.tenant,
          kind: 'acting-for-tenant',
          actor: { component: SESSION_WORK_COMPONENT },
          work: { owner: SESSION_WORK_OWNER, work: verdict.session },
        }
      : {
          tenant: verdict.tenant,
          kind: 'acting-for-tenant',
          actor: { component: PERSON_CALLS_COMPONENT },
          work: { owner: PERSON_CALLS_OWNER, work: verdict.account },
        }
  return succeed(subject)
}

type TenantJson = Readonly<{
  name: 'TenantId'
  organization: Readonly<{ name: 'OrganizationId'; text: string }>
  account: Readonly<{ name: 'AccountId'; text: string }>
}>

function tenantJson(tenant: TenantId): TenantJson {
  return {
    name: 'TenantId',
    organization: { name: 'OrganizationId', text: tenant.organization.text },
    account: { name: 'AccountId', text: tenant.account.text },
  }
}

function encodePrincipal(principal: unknown): PrincipalJson {
  const work = sessionWorkOf(principal)
  if (work !== undefined)
    return {
      kind: 'acting-for-tenant',
      actor: { kind: 'system', component: SESSION_WORK_COMPONENT },
      work: { owner: SESSION_WORK_OWNER, work: work.session },
      tenant: tenantJson(work.principal.tenant),
    }
  const person = personCallOf(principal)
  if (person === undefined)
    throw new TypeError('Only a session work or a person call principal is kept in a source')
  return {
    kind: 'acting-for-tenant',
    actor: { kind: 'system', component: PERSON_CALLS_COMPONENT },
    work: { owner: PERSON_CALLS_OWNER, work: person.account },
    tenant: tenantJson(person.principal.tenant),
  }
}

/** Who calls: the work of a session, or a person; each named by what it is, verified now. */
export type ReleaseToolCaller =
  | Readonly<{ kind: 'session'; tenant: TenantId; session: string }>
  | Readonly<{ kind: 'person'; tenant: TenantId; account: string }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

async function callerWith(
  verifier: PrincipalVerifier,
  principal: unknown,
  tenant?: TenantId,
): Promise<ReleaseToolCaller> {
  const work = await verifySessionWork(verifier, principal, tenant)
  if (work.kind === 'session')
    return { kind: 'session', tenant: work.principal.tenant, session: work.session }
  if (work.kind === 'unavailable') return work
  const person = await verifyPersonCall(verifier, principal, tenant)
  if (person.kind === 'person')
    return { kind: 'person', tenant: person.principal.tenant, account: person.account }
  return person
}

/** The consumer each caller may name: the Agent's action for a session, the person's own calls for a person. */
function consumerFits(caller: ReleaseToolCaller, consumer: ConsumerRef): boolean {
  if (caller.kind === 'session')
    return consumer.owner === AGENT_CONSUMER_OWNER && consumer.purpose === AGENT_CONSUMER_PURPOSE
  return (
    caller.kind === 'person' &&
    consumer.owner === PERSON_CALL_CONSUMER.owner &&
    consumer.purpose === PERSON_CALL_CONSUMER.purpose &&
    consumer.work === caller.account
  )
}

export const releasePrincipalCodec: PrincipalCodec<unknown> = Object.freeze({
  encode: encodePrincipal,
  // The decoded value is data, never a live principal: `samePrincipal` compares encodings only.
  decode: (value: PrincipalJson) => succeed<unknown>(value),
})

export type ReleaseToolIdentity = Readonly<{
  access: ToolHostAccess<unknown>
  subjects: LocalToolRuntimeInput['subjects']
  sourceAuthority: ToolInvokeAuthority<unknown>
  sessionOf(principal: unknown, tenant: TenantId): Promise<string | undefined>
  sessionWork(principal: unknown, tenant: TenantId): Promise<VerifiedSessionWork>
  caller(principal: unknown, tenant: TenantId): Promise<ReleaseToolCaller>
}>

export function createReleaseToolIdentity(holder: ToolRuntimeHolder): ReleaseToolIdentity {
  const { verifier, standing } = identityPorts(holder)
  const admission = referenceAdmissionCheck({ verifier, standing, permits: null })
  const guard = createToolAccessGuard(() => admission)
  const accounts = createToolAccountsGuard(() => admission)
  const project = (principal: unknown) => projectWith(verifier, principal)

  const sessionWork = (principal: unknown, tenant: TenantId) =>
    verifySessionWork(verifier, principal, tenant)
  const sessionOf = async (principal: unknown, tenant: TenantId) => {
    const verdict = await sessionWork(principal, tenant)
    return verdict.kind === 'session' ? verdict.session : undefined
  }

  const subjects: LocalToolRuntimeInput['subjects'] = {
    project,
    async resolveSessionWork(input) {
      const work = holder.workPrincipals()
      if (work === undefined)
        return fail({
          kind: 'unavailable',
          dependency: 'sessionWorkPrincipals',
          diagnostic: 'the session work principal source is not installed',
        })
      try {
        const session = input.session as SessionId
        const issued = await work.forSession({
          actor: 'coordinator',
          tenant: input.tenant,
          session,
        })
        if ('ok' in issued) return succeed<unknown>(issued.ok)
        return issued.failure.kind === 'denied'
          ? fail({ kind: 'denied', action: 'tool-session-work' })
          : fail({
              kind: 'unavailable',
              dependency: 'sessionWorkPrincipals',
              diagnostic: `the session work principal was not issued: ${issued.failure.kind}${issued.failure.kind === 'unavailable' ? ` (${issued.failure.owner}: ${issued.failure.diagnostic})` : ''}`,
            })
      } catch {
        return fail({
          kind: 'unavailable',
          dependency: 'sessionWorkPrincipals',
          diagnostic: 'the session work principal source threw',
        })
      }
    },
    async resolvePersonCall({ tenant, account }) {
      const principal = holder.personCalls(tenant)
      if (principal === undefined)
        return fail({
          kind: 'unavailable',
          dependency: 'personCalls',
          diagnostic: 'the person call principal was not issued',
        })
      return personCallOf(principal, tenant)?.account === account
        ? succeed<unknown>(principal)
        : fail({ kind: 'denied', action: 'tool-person-call' })
    },
  }

  const caller = (principal: unknown, tenant?: TenantId) => callerWith(verifier, principal, tenant)
  const notCaller = (verdict: ReleaseToolCaller): AccessVerdict =>
    verdict.kind === 'unavailable'
      ? { kind: 'unavailable', diagnostic: 'principal verifier unavailable' }
      : { kind: 'denied', reason: 'not-a-session-work-principal' }

  const sourceAuthority: ToolInvokeAuthority<unknown> = {
    async qualify(input): Promise<AccessVerdict> {
      const verdict = await caller(input.principal)
      if (verdict.kind !== 'session' && verdict.kind !== 'person') return notCaller(verdict)
      if (!tenantEquals(verdict.tenant, input.tenant))
        return { kind: 'denied', reason: 'foreign-tenant' }
      if (consumerFits(verdict, input.consumer)) return { kind: 'allowed' }
      return verdict.kind === 'session'
        ? { kind: 'denied', reason: 'not-an-agent-action-consumer' }
        : { kind: 'denied', reason: 'not-a-person-call-consumer' }
    },
    async samePrincipal({ current, original }): Promise<AccessVerdict> {
      const verdict = await caller(current)
      if (verdict.kind !== 'session' && verdict.kind !== 'person') return notCaller(verdict)
      try {
        return canonicalDigest(encodePrincipal(current)) === canonicalDigest(original)
          ? { kind: 'allowed' }
          : { kind: 'denied', reason: 'different-original-subject' }
      } catch {
        return { kind: 'denied', reason: 'different-original-subject' }
      }
    },
  }

  return Object.freeze({
    access: { guard, start: guard, accounts },
    subjects,
    sourceAuthority,
    sessionOf,
    sessionWork,
    caller,
  })
}
