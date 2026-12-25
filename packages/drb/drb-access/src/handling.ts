import type { Actor, Asker, Outcome, Refusal } from '@omne-harness/drb-contract'
import type { DrbRefusalBody } from '@omne-harness/drb-protocol'
import type { TenantId as LegalTenantId } from '@omne-harness/legal-identity'
import type { DrbChangeFeed, DrbFaces, DrbPrincipals, NewSessions } from './ports.ts'
import { refusalOf, tenantTextOf } from './projection.ts'

export type DrbContributionInput = Readonly<{
  principals: DrbPrincipals
  sessions: NewSessions
  faces: () => DrbFaces | undefined
  changes: () => DrbChangeFeed | undefined
}>

type Login = Parameters<DrbPrincipals['actingFor']>[0]

const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })
const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
export const succeeded = <B>(body: B) => ({ outcome: 'succeeded', body }) as const
export const recalled = <B>(again: boolean, body: B) =>
  again ? ({ outcome: 'no-change', body } as const) : succeeded(body)

type Refused =
  | Readonly<{ outcome: 'invalid'; body: DrbRefusalBody }>
  | Readonly<{ outcome: 'not-found'; body: DrbRefusalBody }>

/** Not found is one answer for absent, deleted and another tenant's; every other refusal is invalid. */
export const refused = (refusal: Refusal): Refused =>
  refusal.code === 'not-found'
    ? { outcome: 'not-found', body: refusalOf(refusal) }
    : { outcome: 'invalid', body: refusalOf(refusal) }

async function settled<T>(call: () => Promise<Outcome<T> | null>): Promise<Outcome<T> | null> {
  try {
    return await call()
  } catch {
    return null
  }
}

/** Step four for reads: a throw, like an answer nobody knows, is an unavailable basis. */
export async function reading<T, D>(call: () => Promise<Outcome<T>>, done: (value: T) => D) {
  const outcome = await settled(call)
  if (outcome?.kind === 'done') return done(outcome.value)
  return outcome?.kind === 'refused' ? refused(outcome.refusal) : UNAVAILABLE
}

/** Step four for commits: after a throw nobody knows whether the facts were written. */
export async function committing<T, D>(call: () => Promise<Outcome<T>>, done: (value: T) => D) {
  const outcome = await settled(call)
  if (outcome === null) return UNKNOWN
  switch (outcome.kind) {
    case 'done':
      return done(outcome.value)
    case 'refused':
      return refused(outcome.refusal)
    case 'basis-unavailable':
      return UNAVAILABLE
    case 'unknown':
      return UNKNOWN
  }
}

export type Ready = Readonly<{ outcome: null; faces: DrbFaces; asker: Asker; by: Actor }>

/** Steps one to three: the login acts for the tenant, the person is current, the services are here. */
export async function prepare(
  input: DrbContributionInput,
  login: Login,
  tenant: LegalTenantId,
): Promise<Ready | typeof DENIED | typeof UNAVAILABLE> {
  const tenantText = tenantTextOf(tenant)
  try {
    const issued = await input.principals.actingFor(login, tenantText)
    if ('refused' in issued) return issued.refused === 'denied' ? DENIED : UNAVAILABLE
    const faces = input.faces()
    if (faces === undefined) return UNAVAILABLE
    const { asker, person } = input.principals.callerOf(issued.ok, tenantText)
    return { outcome: null, faces, asker, by: { kind: 'person', principal: person } }
  } catch {
    return UNAVAILABLE
  }
}
