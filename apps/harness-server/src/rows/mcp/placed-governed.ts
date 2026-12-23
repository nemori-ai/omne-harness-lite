import type { TenantId } from '@omne-harness/legal-identity'
import {
  MCP_ENDPOINT_GATE,
  MCP_INVOKE_GATE,
  type EndpointGovernance,
} from '@omne-harness/mcp-bridge'
import type { EndpointRef } from '@omne-harness/mcp-contract'
import { PLUGIN_CATEGORY, memberItemId } from '@omne-harness/plugin-host-local'
import type { SecretBindingKey } from '@omne-harness/settings'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import { holdingKey } from '../../assets/official-holdings.ts'
import { categoryCapabilityId } from '../../entry/category-gates.ts'
import { MCP_CATEGORY } from './endpoints.ts'

const PLUGIN = `${PLUGIN_CATEGORY}:`

/** The plugin and the key of the member an endpoint a plugin put is: its holding is `plugin:<plugin>/<key>`. */
export function placedOf(holding: string): Readonly<{ plugin: string; key: string }> | undefined {
  if (!holding.startsWith(PLUGIN)) return undefined
  const rest = holding.slice(PLUGIN.length)
  const at = rest.indexOf('/')
  return at <= 0 || at === rest.length - 1
    ? undefined
    : { plugin: rest.slice(0, at), key: rest.slice(at + 1) }
}

/** An endpoint a plugin put is governed by the plugin the tenant holds: its permission is the gate of that plugin for this member. */
// The title is the one the settings of the plugin give that gate, so the card and the settings say the same.
export function placedGovernance(ref: EndpointRef): EndpointGovernance | undefined {
  const placed = placedOf(ref.holding)
  if (placed === undefined) return undefined
  return {
    capability: { category: PLUGIN_CATEGORY, name: placed.plugin },
    gate: {
      id: memberItemId(MCP_CATEGORY, placed.key, MCP_INVOKE_GATE),
      title: `${placed.key}：${MCP_ENDPOINT_GATE.title}`,
    },
  }
}

/** Where a settings item of a plugin the tenant holds is kept: its settings are the plugin category's, under its name. */
export function pluginItemKey(tenant: TenantId, plugin: string, item: string): SecretBindingKey {
  return holdingKey(
    { layer: 'tenant', tenant },
    {
      providerId: GUEST_TOOL_GATES.ownerId,
      definitionId: categoryCapabilityId(PLUGIN_CATEGORY, plugin),
    },
    item,
  )
}

/** Where a secret item of an endpoint a plugin put is kept: under the settings of the plugin the tenant holds. */
export function placedSecretKey(
  tenant: TenantId,
  holding: string,
  item: string,
): SecretBindingKey | undefined {
  const placed = placedOf(holding)
  if (placed === undefined) return undefined
  return pluginItemKey(tenant, placed.plugin, memberItemId(MCP_CATEGORY, placed.key, item))
}
