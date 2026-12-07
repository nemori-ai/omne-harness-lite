import type {
  PrincipalStanding,
  PrincipalStandingSource,
  PrincipalVerifier,
  TenantStandingSource,
} from '@omne-harness/identity'
import { tenantCodec, tenantEquals } from '@omne-harness/legal-identity'

/** Taken on every call; undefined while that service is not there. */
export type PrincipalStandingDependencies = Readonly<{
  verifier(): Pick<PrincipalVerifier, 'verify'> | undefined
  standing(): Pick<TenantStandingSource, 'read'> | undefined
}>

const MEMBER: PrincipalStanding = Object.freeze({ kind: 'member' })
const NOT_MEMBER: PrincipalStanding = Object.freeze({ kind: 'not-member' })
const UNAVAILABLE: PrincipalStanding = Object.freeze({ kind: 'unavailable' })

/** A read of another service: undefined when that service is absent or throws. */
async function attempt<T>(read: () => Promise<T> | undefined): Promise<T | undefined> {
  try {
    return await read()
  } catch {
    return undefined
  }
}

/** The order of identity 「主体的资格」; both readings are taken and asked again on every call. */
export function principalStandingOf(deps: PrincipalStandingDependencies): PrincipalStandingSource {
  return Object.freeze({
    async read({ principal, tenant }: Readonly<{ principal: unknown; tenant: string }>) {
      const asked = tenantCodec.parse(tenant)
      if (!asked.ok) return NOT_MEMBER
      const verified = await attempt(() => deps.verifier()?.verify(principal))
      if (verified === undefined || verified.kind === 'unavailable') return UNAVAILABLE
      if (verified.kind === 'rejected') return NOT_MEMBER
      const { principal: who } = verified
      if (who.kind !== 'acting-for-tenant' || !tenantEquals(who.tenant, asked.value))
        return NOT_MEMBER
      const reading = await attempt(() => deps.standing()?.read({ tenant: asked.value }))
      if (reading === undefined || reading.kind === 'unavailable') return UNAVAILABLE
      return reading.kind === 'member' ? MEMBER : NOT_MEMBER
    },
  })
}
