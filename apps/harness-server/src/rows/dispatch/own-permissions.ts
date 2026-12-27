import type { Context } from '@deepseek-ai/cordis'
import type { OwnPermissions } from '@omne-harness/dispatch'
import { tenantCodec } from '@omne-harness/legal-identity'
import { sessionActionStandingKey } from '../authorization/action-standing.ts'
import { sessionWorkOf } from '../tool-runtime/session-work.ts'

const UNAVAILABLE = { kind: 'unavailable' } as const

/** Judged of the session and not of the round it is in, as a call of it is. */
export function ownPermissionsOf(ctx: Context): OwnPermissions {
  return {
    async standing({ tenant: text, subject }, call) {
      const tenant = tenantCodec.parse(text)
      const standing = ctx.get(sessionActionStandingKey, false)
      if (!tenant.ok || standing === undefined) return UNAVAILABLE
      const work = sessionWorkOf(subject, tenant.value)
      if (work === undefined) return UNAVAILABLE
      const who = { principal: work.principal, tenant: tenant.value, execution: null }
      const { stands, gate } = await standing.of(who, call)
      return stands === 'unavailable' ? UNAVAILABLE : { kind: 'read', value: { stands, gate } }
    },
  }
}
