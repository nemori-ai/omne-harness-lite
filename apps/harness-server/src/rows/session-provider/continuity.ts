import { tenantCodec } from '@omne-harness/legal-identity'
import {
  continuesFrom,
  type SessionContinuity,
  type SessionId,
} from '@omne-harness/session-contract'
import { SessionContinuityService } from '@omne-harness/session-cordis-contract/cordis'
import { segmentOf } from './line.ts'

const answer = (kind: SessionContinuity['kind']): SessionContinuity => Object.freeze({ kind })
const CONTINUES = answer('continues')
const NOT = answer('not')
const UNAVAILABLE = answer('unavailable')

/** The provider of `sessionContinuity`: whether the asked session is on the line of the origin, after it. */
export class SessionContinuityProvider extends SessionContinuityService {
  readonly read: SessionContinuityService['read'] = async ({ tenant, origin, session }) => {
    const asked = tenantCodec.parse(tenant)
    if (!asked.ok) return NOT
    const at = { tenant: asked.value, session: session as SessionId }
    const segment = await segmentOf(this.ctx, at)
    if (segment === 'unavailable') return UNAVAILABLE
    return segment !== 'none' && continuesFrom(segment, origin as SessionId) ? CONTINUES : NOT
  }
}
