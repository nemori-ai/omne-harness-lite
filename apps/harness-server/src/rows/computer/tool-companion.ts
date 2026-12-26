import type { Context } from '@deepseek-ai/cordis'
import { appDirectoryAt } from '@omne-harness/computer-host-local'
import {
  answerBefore,
  attachComputerCall,
  COMPUTER_RETURN_AFTER,
  COMPUTER_RETURN_AFTER_DEFAULT,
  lendAppDirectory,
  windowReturnAfterMs,
} from '@omne-harness/computer-tools'
import type { TenantId } from '@omne-harness/legal-identity'
import { encodeToolInvocationRef } from '@omne-harness/tool-contract'
import { invocationSourceIdentities } from '@omne-harness/tool-host-local'
import { answered } from '../tool-bindings/answered.ts'
import type { ToolCompanion } from '../tool-bindings/companion.ts'
import { toolSettingReadsOf } from '../tool-host/setting-reads.ts'
import { cardWaitsOf } from '../tool-hitl/hand-over-cards.ts'
import { personStandingOf } from '../tool-hitl/person-standing.ts'
import { desktopHolderOf } from './holder.ts'

export const computerCompanion: ToolCompanion = {
  tool: 'Computer',
  async answerBefore(ctx, { tenant, command, params }) {
    const holder = desktopHolderOf(ctx)
    return holder === undefined || command === null
      ? null
      : answerBefore(appDirectoryAt(holder), tenant, command, params)
  },
  lendToRelease(ctx, { signal }) {
    const holder = desktopHolderOf(ctx)
    if (holder !== undefined) lendAppDirectory(signal, appDirectoryAt(holder))
    return () => undefined
  },
  attachToCall(ctx, call, scope) {
    const { tenant, principal, request } = call
    const { admission } = invocationSourceIdentities(tenant, request.consumer)
    const token = encodeToolInvocationRef({ tenant, call: call.call, admission })
    const waits = cardWaitsOf(ctx)
    return attachComputerCall(scope, {
      personAnswers: () => answered(() => personStandingOf(ctx, call), 'unavailable'),
      ...('ok' in token ? { token: token.ok } : {}),
      cardWaits: text => waits(principal, tenant, text),
      returnAfterMs: () => windowReturnAfterOf(ctx, tenant),
    })
  },
}

/** How long a window may stay with a person who does nothing in it: as the tenant or its organization set it, else the
 * operator, else as declared, also while that cannot be read. */
export async function windowReturnAfterOf(ctx: Context, tenant: TenantId): Promise<number | null> {
  const reads = toolSettingReadsOf(ctx)
  const own = await reads.tenantSettings(tenant, 'Computer').catch(() => undefined)
  const set = {
    ...reads.operatorSettings('Computer'),
    ...(own !== undefined && 'ok' in own ? own.ok : {}),
  }
  const minutes = set[COMPUTER_RETURN_AFTER]
  return windowReturnAfterMs(typeof minutes === 'number' ? minutes : COMPUTER_RETURN_AFTER_DEFAULT)
}
