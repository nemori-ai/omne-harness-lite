import type { TenantActing } from '@omne-harness/assets'
import {
  noArguments,
  referenceAdmissionCheck,
  type AdmissionInput,
} from '@omne-harness/authorization'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { tenantCodec, tenantEquals } from '@omne-harness/legal-identity'
import { classify, delegateOf } from '../authorization/principals.ts'

function publishAdmission(principal: unknown, tenant: string): AdmissionInput | undefined {
  const who = delegateOf(principal) ?? classify(principal)
  const parsed = tenantCodec.parse(tenant)
  if (who === null || !('work' in who.principal) || !parsed.ok) return undefined
  if (!tenantEquals(who.principal.tenant, parsed.value)) return undefined
  return {
    access: { principal: who.principal, tenant: parsed.value },
    operation: { owner: 'assets', name: 'publish' },
    target: { owner: 'assets', kind: 'tenant-scope', key: tenant },
    arguments: noArguments(),
    requires: [],
    permit: null,
  }
}

/** Whoever may act for the tenant may publish to it; asked on every call. An admission it cannot read is warned of. */
export function publishActing(identity: {
  verifier: PrincipalVerifier
  standing: TenantStandingSource
  warn?: (text: string) => void
}): TenantActing<unknown> {
  const { warn, ...ports } = identity
  const admission = referenceAdmissionCheck({ ...ports, permits: null })
  const unavailable = (why: string) => {
    warn?.(`the admission of an asset access answered unavailable: ${why}`)
    return 'unavailable' as const
  }
  return Object.freeze({
    async admit({ principal, tenant }) {
      const request = publishAdmission(principal, tenant)
      if (request === undefined) return 'denied'
      try {
        const answer = await admission.check(request)
        return answer.kind === 'allowed'
          ? 'admitted'
          : answer.kind === 'denied'
            ? 'denied'
            : unavailable(answer.diagnostic)
      } catch (error) {
        return unavailable(
          `the check threw (${error instanceof Error ? error.name : typeof error})`,
        )
      }
    },
  })
}
