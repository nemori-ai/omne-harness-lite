import { tenantCodec } from '@omne-harness/legal-identity'
import {
  continuesFrom,
  type SessionContinuity,
  type SessionId,
} from '@omne-harness/session-contract'
import {
  SessionContinuityService,
  sessionWorkPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'

const CONTINUES: SessionContinuity = Object.freeze({ kind: 'continues' })
const NOT: SessionContinuity = Object.freeze({ kind: 'not' })
const UNAVAILABLE: SessionContinuity = Object.freeze({ kind: 'unavailable' })

/**
 * The provider of `sessionContinuity`: each call reads the asked session's record as its coordinator
 * reads it. A session the tenant has none of is `not`, the same answer as one that came another way.
 */
export class SessionContinuityProvider extends SessionContinuityService {
  readonly read: SessionContinuityService['read'] = async ({ tenant, origin, session }) => {
    const asked = tenantCodec.parse(tenant)
    if (!asked.ok) return NOT
    try {
      if (this.ctx.get(sessionWorkPrincipalsKey, false) === undefined) return UNAVAILABLE
      const at = { tenant: asked.value, session: session as SessionId }
      const issued = await coordinatorPrincipalsOf(this.ctx)(at)
      if ('failure' in issued) return issued.failure.kind === 'denied' ? NOT : UNAVAILABLE
      const work = await sessionWorkReaderOf(this.ctx)({ principal: issued.ok, ...at })
      if (work === undefined || 'failure' in work) return UNAVAILABLE
      return continuesFrom(work.ok.relation, origin as SessionId) ? CONTINUES : NOT
    } catch {
      return UNAVAILABLE
    }
  }
}
