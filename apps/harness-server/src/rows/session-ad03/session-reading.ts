import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { sessionWorkingDirectoryKey } from './working-directory.ts'

/** A session read for the side of the system, and where it works, as the principal that works in it. */
export function sessionReadingOf(ctx: Context) {
  const maintainer = ctx.intercept(sessionKey, { caller: 'maintainer' })

  /** The session, as the principal that works in it. */
  async function asSession(tenant: TenantId, session: string): Promise<unknown> {
    const issued = await toolRuntimeHolder(ctx)
      .workPrincipals()
      ?.forSession({ actor: 'maintainer', tenant, session: session as SessionId })
    return issued !== undefined && 'ok' in issued ? issued.ok : null
  }
  async function workOf(tenant: TenantId, session: string): Promise<WorkSnapshot | null> {
    const principal = await asSession(tenant, session)
    if (principal === null) return null
    const named = { principal, tenant, session: session as SessionId, opensAtRest: true }
    const read = await (
      maintainer.get(sessionKey, false) as SessionService | undefined
    )?.work.readWork(named)
    return read !== undefined && 'ok' in read ? read.ok : null
  }
  async function directoryOf(tenant: TenantId, work: WorkSnapshot) {
    const principal = await asSession(tenant, work.session)
    if (principal === null) return null
    const directory = ctx.get(sessionWorkingDirectoryKey, false)
    const at = await directory?.inForce({ principal, tenant, snapshot: work })
    return at === undefined || 'unavailable' in at ? null : at
  }
  return { asSession, workOf, directoryOf }
}
