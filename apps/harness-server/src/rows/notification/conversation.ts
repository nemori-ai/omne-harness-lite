import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionDirectory, SessionId } from '@omne-harness/session-contract'
import {
  sessionKey,
  sessionWorkPrincipalsKey,
  type SessionService,
} from '@omne-harness/session-cordis-contract/cordis'
import { sessionListingOf } from '../session-access/index.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'

/** The conversation a person opened that this session works for: itself, or the one at the top of those that dispatched it. */
export type ConversationOf = (tenant: string, session: string) => Promise<string>

/** Read as the session itself at each ask. What cannot be read now is a conversation of its own, never a guess at another. */
export function conversationOf(ctx: Context): ConversationOf {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  const read = async (tenantRef: string, session: SessionId): Promise<string> => {
    const tenant = tenantCodec.parse(tenantRef)
    const directory = (reader.get(sessionKey, false) as SessionService | undefined)?.directory
    if (!tenant.ok || directory === undefined) return session
    if (ctx.get(sessionWorkPrincipalsKey, false) === undefined) return session
    const at = { tenant: tenant.value, session }
    const issued = await coordinatorPrincipalsOf(ctx)(at)
    if ('failure' in issued) return session
    const listing = sessionListingOf(directory as SessionDirectory<Principal>)
    const placed = await listing.place({ ...at, principal: issued.ok as Principal })
    return 'ok' in placed ? placed.ok.conversation : session
  }
  return (tenant, session) => read(tenant, session as SessionId).catch(() => session)
}
