import type { Context } from '@deepseek-ai/cordis'
import { letThroughItemOf } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SettingView } from '@omne-harness/settings'
import { categoryCapabilityId, categoryEnforcementKey } from '../../entry/category-gates.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { definitionMappingsKey } from './definition-mappings.ts'
import { definitionSwitchIn } from './definition-switches.ts'
import { DEFINITION_CATEGORY } from './entry.ts'
import { entriesOf } from './held-names.ts'

type Let = Readonly<{ gate: string; by: string; target?: string }>
type Item = Pick<SettingView, 'owner' | 'item' | 'kind'>

const gateKey = (capabilityId: string, enforcementKey: string) =>
  JSON.stringify([capabilityId, enforcementKey])

/** Every action a person let an agent of the tenant do unasked. What cannot be read now is left out: the page of the agent says so. */
async function letThroughIn(ctx: Context, tenant: TenantId): Promise<readonly Let[]> {
  const layers = await askerLayersOf(ctx, DEFINITION_CATEGORY)({ tenant })
  const entries = (layers && (await entriesOf(layers, DEFINITION_CATEGORY))) ?? []
  const names = new Set(
    entries.filter(({ enabled }) => enabled).map(({ capability }) => capability.name),
  )
  const mappings = ctx.get(definitionMappingsKey, false)
  const switchOf = definitionSwitchIn(ctx)
  const found: Let[] = []
  for (const name of names) {
    const read = await mappings?.named({ tenant }, name)
    if (read?.kind !== 'found') continue
    for (const request of read.side.definition.letThrough ?? []) {
      if ((await switchOf(tenant, name, letThroughItemOf(request))) !== 'open') continue
      const { capabilityId, enforcementKey, target } = request
      const gate = gateKey(capabilityId, enforcementKey)
      found.push({ gate, by: name, ...(target === undefined ? {} : { target }) })
    }
  }
  return found
}

const gateOf = ({ owner, item, kind }: Item): string | undefined =>
  kind === 'permission' && owner.kind === 'asset'
    ? gateKey(
        categoryCapabilityId(owner.category, owner.name),
        categoryEnforcementKey(owner.category, { id: item }),
      )
    : undefined

/** The items, each permission with the agents that are not asked for it. The agents are read once for all, and only where there is a permission. */
export const withUnasked =
  (ctx: Context) =>
  async (tenant: TenantId, items: readonly SettingView[]): Promise<readonly SettingView[]> => {
    if (!items.some(item => gateOf(item) !== undefined)) return items
    const lets = await letThroughIn(ctx, tenant).catch(() => [])
    if (lets.length === 0) return items
    return items.map(item => {
      const gate = gateOf(item)
      const unasked = lets
        .filter(each => each.gate === gate)
        .map(({ by, target }) => ({ by, ...(target === undefined ? {} : { target }) }))
      return unasked.length === 0 ? item : { ...item, unasked }
    })
  }
