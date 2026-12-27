import type { Context } from '@deepseek-ai/cordis'
import type { BodyContract } from '@omne-harness/assets'
import type { TenantId } from '@omne-harness/legal-identity'
import { PLUGIN_CATEGORY, placesServerMember } from '@omne-harness/plugin-host-local'
import { TOOL_ENTRY_SOURCES_POINT } from '@omne-harness/tool-contract/provider'
import { GUEST_TOOL_PROGRAM_CALLS } from '@omne-harness/tool-host-local'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'

type Settings = NonNullable<Awaited<ReturnType<NonNullable<BodyContract['settings']>>>>

const GROUP = 'tools'
const { id, ...presentation } = GUEST_TOOL_PROGRAM_CALLS

function withItem(own: Settings | null, name: string): Settings {
  return {
    providerId: own?.providerId ?? 'plugin.tools',
    definitionId: own?.definitionId ?? name,
    version: own?.version ?? '1',
    groups: [
      ...(own?.groups ?? []),
      {
        id: GROUP,
        parentId: null,
        title: '工具',
        description: `谁能用 plugin ${name} 带来的工具。`,
        order: 0,
      },
    ],
    items: [
      ...(own?.items ?? []),
      {
        id,
        groupId: GROUP,
        category: 'preference',
        presentation: { ...presentation, adoption: 'next-read', byPerson: true },
        valueSchema: { type: 'boolean' },
        default: { kind: 'value', value: false },
        merge: 'override',
        sensitivity: 'ordinary',
      },
    ],
  }
}

/** A plugin that brings tools has one setting more, whatever its manifest says of them: whether programs may call these. */
export const withProgramCalls = (contract: BodyContract): BodyContract => ({
  ...contract,
  async settings(body, context) {
    const own = (await contract.settings?.(body, context)) ?? null
    const name = context?.capabilityName
    return name !== undefined && placesServerMember(body, TOOL_ENTRY_SOURCES_POINT)
      ? withItem(own, name)
      : own
  },
})

/** What the tenant set for the plugin it holds, read now. Not set, not to be read and held by nobody are all no. */
export async function programCallsAllowed(
  ctx: Context,
  tenant: TenantId,
  plugin: string,
): Promise<boolean> {
  const asset = { category: PLUGIN_CATEGORY, name: plugin }
  const items = await ctx.get(tenantAssetSettingsKey, false)?.items({ tenant, asset })
  if (items === undefined || items === 'unknown') return false
  const view = items.find(each => each.item === id)
  if (view?.kind !== 'ordinary') return false
  const { value } = view.effective
  return value.kind === 'set' && value.value === true
}
