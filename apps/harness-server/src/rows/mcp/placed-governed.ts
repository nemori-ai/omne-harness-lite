import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { EndpointGovernance } from '@omne-harness/mcp-bridge'
import {
  gateOfAction,
  governedGatesOf,
  parseEndpointBody,
  type EndpointDefinition,
  type EndpointRef,
  type SettingValue,
} from '@omne-harness/mcp-contract'
import type { AdoptionView } from '@omne-harness/mcp-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { PLUGIN_CATEGORY, memberItemId } from '@omne-harness/plugin-host-local'
import type { SecretBindingKey } from '@omne-harness/settings'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import { holdingKey } from '../../assets/official-holdings.ts'
import { categoryCapabilityId } from '../../entry/category-gates.ts'
import { heldKey } from '../settings/bound-keys.ts'
import { MCP_CATEGORY } from './endpoints.ts'

const PLUGIN = `${PLUGIN_CATEGORY}:`

/** The member an endpoint a plugin put is; `held` is the holding of the plugin, absent for an official one. */
export type Placed = Readonly<{ plugin: string; held?: string; key: string }>

export const placedHolding = ({ plugin, held, key }: Placed): string =>
  `${PLUGIN}${plugin}${held === undefined ? '' : `@${held}`}/${key}`

export function placedOf(holding: string): Placed | undefined {
  if (!holding.startsWith(PLUGIN)) return undefined
  const rest = holding.slice(PLUGIN.length)
  const at = rest.indexOf('/')
  if (at <= 0 || at === rest.length - 1) return undefined
  const [plugin = '', held] = rest.slice(0, at).split('@')
  if (plugin === '' || held === '') return undefined
  return { plugin, ...(held === undefined ? {} : { held }), key: rest.slice(at + 1) }
}

/** What the actions of an endpoint are governed by: its own holding, or for one a plugin put, the plugin the tenant holds. */
// The titles are those the settings of the holder give the gates, so the card and the settings say the same.
export function governanceOfEndpoint(
  ref: EndpointRef,
  definition: Pick<EndpointDefinition, 'gates'>,
  target: SettingValue<string>,
): EndpointGovernance {
  const placed = placedOf(ref.holding)
  const idOf = (gate: string) =>
    placed === undefined ? gate : memberItemId(MCP_CATEGORY, placed.key, gate)
  return {
    capability:
      placed === undefined
        ? { category: MCP_CATEGORY, name: ref.name }
        : { category: PLUGIN_CATEGORY, name: placed.plugin },
    server: target.kind === 'value' ? target.value : null,
    gates: governedGatesOf(definition).map(({ id, title, default: asked, ceiling }) => ({
      id: idOf(id),
      title: placed === undefined ? title : `${placed.key}：${title}`,
      default: asked,
      ...(ceiling === undefined ? {} : { ceiling }),
    })),
    gateOf: action => idOf(gateOfAction(definition, action)),
  }
}

/** The governance of an endpoint as it is adopted now. */
export const endpointGovernance =
  (adoption: () => Pick<AdoptionView<unknown, unknown>, 'endpoint'> | undefined) =>
  async (
    access: Access<unknown>,
    ref: EndpointRef,
  ): Promise<Outcome<EndpointGovernance, 'unknown'>> => {
    const adopted = (await adoption()?.endpoint(access, ref)) ?? fail('unknown' as const)
    if ('failure' in adopted || adopted.ok === 'not-adopted') return fail('unknown')
    const definition = parseEndpointBody(adopted.ok.body, ref.name)
    return 'failure' in definition
      ? fail('unknown')
      : succeed(governanceOfEndpoint(ref, definition.ok, adopted.ok.settings.target))
  }

export function pluginItemKey(
  tenant: TenantId,
  { plugin, held }: Pick<Placed, 'plugin' | 'held'>,
  item: string,
): SecretBindingKey {
  const named = holdingKey(
    { layer: 'tenant', tenant },
    {
      providerId: GUEST_TOOL_GATES.ownerId,
      definitionId: categoryCapabilityId(PLUGIN_CATEGORY, plugin),
    },
    item,
  )
  return held === undefined ? named : heldKey(named, held)
}

/** Where a secret item of an endpoint a plugin put is kept: under the settings of the plugin the tenant holds. */
export function placedSecretKey(
  tenant: TenantId,
  holding: string,
  item: string,
): SecretBindingKey | undefined {
  const placed = placedOf(holding)
  if (placed === undefined) return undefined
  return pluginItemKey(tenant, placed, memberItemId(MCP_CATEGORY, placed.key, item))
}
