import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { connectItemOf } from '../../entry/tool-connects.ts'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import { inWorkspace } from '../tenant-assets/layers.ts'
import { TOOL_CATEGORY } from '../tool-host/held-tools.ts'

export type ConnectStanding = 'allowed' | 'not-allowed' | 'not-declared' | 'unavailable'

/** Whether a person allowed this tool a destination it declares. What a workspace brings declares nothing that counts. */
export const connectStandingIn =
  (ctx: Context) =>
  async (
    tenant: TenantId,
    definition: ToolDefinition,
    destination: string,
  ): Promise<ConnectStanding> => {
    if (definition.kind !== 'function' || definition.connects?.includes(destination) !== true)
      return 'not-declared'
    if (inWorkspace(definition.adoption.revision)) return 'not-declared'
    const asset = { category: TOOL_CATEGORY, name: definition.name }
    const items = await ctx.get(tenantAssetSettingsKey, false)?.items({ tenant, asset })
    if (items === undefined || items === 'unknown') return 'unavailable'
    const view = items.find(({ item }) => item === connectItemOf(destination))
    if (view?.kind !== 'ordinary') return 'not-allowed'
    const { value } = view.effective
    return value.kind === 'set' && value.value === true ? 'allowed' : 'not-allowed'
  }
