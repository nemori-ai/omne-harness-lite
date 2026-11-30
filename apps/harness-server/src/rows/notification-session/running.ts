import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'

/** Whether a session has a turn in progress, read from its work the way its coordinator reads it. Undefined: it cannot be read now. */
export function runningOf(ctx: Context) {
  const readWork = sessionWorkReaderOf(ctx)
  return async (tenant: TenantId, session: SessionId): Promise<boolean | undefined> => {
    if (ctx.get(sessionWorkPrincipalsKey, false) === undefined) return undefined
    const issued = await coordinatorPrincipalsOf(ctx)({ tenant, session })
    if ('failure' in issued) return undefined
    const work = await readWork({ principal: issued.ok, tenant, session })
    return work === undefined || 'failure' in work ? undefined : work.ok.run.kind === 'active'
  }
}
