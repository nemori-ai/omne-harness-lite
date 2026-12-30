import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'

/** The conversation a person opened that this session works for: itself, or the one at the top of those that dispatched it. */
export type ConversationOf = (tenant: string, session: string) => Promise<string>

/** Read as the session itself at each ask. What cannot be read now is a conversation of its own, never a guess at another. */
export function conversationOf(ctx: Context): ConversationOf {
  const read = async (tenantRef: string, session: SessionId): Promise<string> => {
    const tenant = tenantCodec.parse(tenantRef)
    const principals = toolRuntimeHolder(ctx).workPrincipals()
    if (!tenant.ok || principals === undefined) return session
    const at = { tenant: tenant.value, session }
    const issued = await principals.forSession({ actor: 'coordinator', ...at })
    if ('failure' in issued) return session
    const access = { ...at, principal: issued.ok, opensAtRest: true } as const
    const work = await sessionWorkReaderOf(ctx)(access)
    return work !== undefined && 'ok' in work ? (work.ok.tree?.root ?? session) : session
  }
  return (tenant, session) => read(tenant, session as SessionId).catch(() => session)
}
