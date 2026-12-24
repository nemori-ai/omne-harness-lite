import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { deriveSessionOperation } from '@omne-harness/session-contract'
import { coordinatorPrincipalsOf } from '../session-adapters/coordinator.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'
import { stopCallOf } from './port.ts'

/** Closes a call that waits for a person who never came: it goes on with the result it said it would have. `reason` is for
 * the log. */
export function callClosingOf(ctx: Context, reason: string) {
  const stopCall = stopCallOf(ctx)
  return async (tenant: TenantId, scope: string, token: string): Promise<boolean> => {
    const owner = await toolHitlHolder(ctx)
      .scopeOwners()
      ?.lookup({ ref: scope } as never)
    const text = tenantCodec.encode(tenant)
    if (owner?.kind !== 'bound' || !tenantEquals(owner.tenant, tenant) || !text.ok) return false
    const at = { tenant, session: owner.session }
    const issued = await coordinatorPrincipalsOf(ctx)(at)
    if ('failure' in issued) return false
    const operation = deriveSessionOperation({
      kind: 'stop-tool-call',
      tenant: text.value,
      session: owner.session,
      call: token,
    })
    const stopped = await stopCall()?.({
      principal: issued.ok,
      ...at,
      operation,
      producer: { kind: 'tool', call: token },
      reason,
    } as never)
    return stopped !== undefined && 'ok' in stopped
  }
}
