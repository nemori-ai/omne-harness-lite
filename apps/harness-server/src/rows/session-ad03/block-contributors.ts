import type { Context } from '@deepseek-ai/cordis'
import { runtimeContextTenantBlocksKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { SESSION_CONTEXT_BLOCKS_POINT } from '@omne-harness/session-cordis-contract/cordis'
import { isReleaseBlock } from '../../assembly/context-definitions.ts'
import { tenantText } from '../../entry/tenant-scope.ts'
import { EXTERNAL_ROWS_KEY, type ExternalRowsUp } from '../../external-standing.ts'
import { pluginServerKey } from '../plugin-server/service.ts'
import type { TenantBlocksInput } from './tenant-blocks.ts'

/** What the assembly knows of who may put a session block beside the point itself. */
export const blockContributors = (
  ctx: Context,
): Pick<TenantBlocksInput, 'taken' | 'withdrawn'> => ({
  taken: (tenant, key) =>
    isReleaseBlock(key) ||
    ctx
      .get(runtimeContextTenantBlocksKey)
      ?.current(tenant)
      .blocks.some(({ declaration }) => declaration.key === key) === true,
  withdrawn: (tenant, key) =>
    ctx.get(pluginServerKey)?.wants(tenantText(tenant), SESSION_CONTEXT_BLOCKS_POINT, key) ===
      false && (ctx.get(EXTERNAL_ROWS_KEY) as ExternalRowsUp | undefined)?.() === true,
})
