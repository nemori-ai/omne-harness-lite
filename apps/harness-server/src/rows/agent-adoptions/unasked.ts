import type { Context } from '@deepseek-ai/cordis'
import {
  letThroughItemOf,
  namedExtensionsOf,
  programItemOf,
  type AgentDefinition,
} from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SettingView } from '@omne-harness/settings'
import { categoryCapabilityId, categoryEnforcementKey } from '../../entry/category-gates.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { definitionMappingsKey } from './definition-mappings.ts'
import { gatesOf } from './definition-rules.ts'
import { definitionSwitchIn, holderOfEntry } from './definition-switches.ts'
import { DEFINITION_CATEGORY } from './entry.ts'
import { entriesOf } from './held-names.ts'
import { namedChecksPortsOf } from './named-checks.ts'

type Let = Readonly<{ gate: string; by: string; target?: string }>
type Brought = Readonly<{
  definition: AgentDefinition
  /** The key of one of its switches among the items of a page. */
  keyOf(item: string): string
}>

const SWITCH = /(?:^|-)(?:let|program)\.[0-9a-f]{24}$/u
const gateKey = (capabilityId: string, enforcementKey: string) =>
  JSON.stringify([capabilityId, enforcementKey])
const itemKey = (category: string, name: string, item: string) =>
  JSON.stringify([category, name, item])

/** The definitions the tenant holds or a plugin brings it. One that cannot be read now is left out: its own page says so. */
async function broughtTo(ctx: Context, tenant: TenantId): Promise<readonly Brought[]> {
  const layers = await askerLayersOf(ctx, DEFINITION_CATEGORY)({ tenant })
  const entries = (layers && (await entriesOf(layers, DEFINITION_CATEGORY))) ?? []
  const mappings = ctx.get(definitionMappingsKey, false)
  const found: Brought[] = []
  const names = new Set<string>()
  for (const entry of entries) {
    const { name } = entry.capability
    if (!entry.enabled || names.has(name)) continue
    names.add(name)
    const read = await mappings?.named({ tenant }, name)
    if (read?.kind !== 'found') continue
    const { asset, itemOf } = holderOfEntry(name, entry.from)
    const keyOf = (item: string) => itemKey(asset.category, asset.name, itemOf(item))
    found.push({ definition: read.side.definition, keyOf })
  }
  return found
}

async function letThroughIn(
  ctx: Context,
  tenant: TenantId,
  brought: readonly Brought[],
): Promise<readonly Let[]> {
  const switchOf = definitionSwitchIn(ctx)
  const found: Let[] = []
  for (const { name, letThrough = [] } of brought.map(({ definition }) => definition))
    for (const request of letThrough) {
      if ((await switchOf(tenant, name, letThroughItemOf(request))) !== 'open') continue
      const { capabilityId, enforcementKey, target } = request
      const gate = gateKey(capabilityId, enforcementKey)
      found.push({ gate, by: name, ...(target === undefined ? {} : { target }) })
    }
  return found
}

/** What each switch is called where a person reads it; null for one that does nothing now: the check behind it runs no program. */
async function calledIn(
  ctx: Context,
  tenant: TenantId,
  brought: readonly Brought[],
): Promise<ReadonlyMap<string, string | null>> {
  const gateOf = gatesOf(ctx, tenant)
  const { named } = namedChecksPortsOf(ctx)
  const called = new Map<string, string | null>()
  for (const { definition, keyOf } of brought) {
    for (const request of definition.letThrough ?? []) {
      const { target } = request
      const said = `不用问：${gateOf(request).said}${target === undefined ? '' : `（${target}）`}`
      called.set(keyOf(letThroughItemOf(request)), said)
    }
    for (const { capability } of namedExtensionsOf(definition)) {
      const check = await named({ principal: undefined, tenant }, capability.name)
      const isProgram = check.kind === 'usable' && check.runs === 'command'
      if (!isProgram && check.kind !== 'unavailable')
        called.set(keyOf(programItemOf(capability.name)), null)
    }
  }
  return called
}

const gateIn = ({ owner, item, kind }: SettingView): string | undefined =>
  kind === 'permission' && owner.kind === 'asset'
    ? gateKey(
        categoryCapabilityId(owner.category, owner.name),
        categoryEnforcementKey(owner.category, { id: item }),
      )
    : undefined
const isSwitch = ({ owner, item }: SettingView): boolean =>
  owner.kind === 'asset' && SWITCH.test(item)

/** The items as a person reads them: a permission with the agents that are not asked for it, and the switches of an agent by the names of their gates. */
export const withUnasked =
  (ctx: Context) =>
  async (tenant: TenantId, items: readonly SettingView[]): Promise<readonly SettingView[]> => {
    const hasGates = items.some(item => gateIn(item) !== undefined)
    const hasSwitches = items.some(isSwitch)
    if (!hasGates && !hasSwitches) return items
    const brought = await broughtTo(ctx, tenant).catch(() => [])
    const lets = hasGates ? await letThroughIn(ctx, tenant, brought).catch(() => []) : []
    const called = hasSwitches ? await calledIn(ctx, tenant, brought).catch(() => null) : null
    return items.flatMap((item): readonly SettingView[] => {
      const { owner } = item
      if (owner.kind === 'asset' && isSwitch(item)) {
        const title = called?.get(itemKey(owner.category, owner.name, item.item))
        if (title === undefined) return [item]
        return title === null ? [] : [{ ...item, declaration: { ...item.declaration, title } }]
      }
      if (item.kind !== 'permission') return [item]
      const gate = gateIn(item)
      const unasked = lets
        .filter(each => each.gate === gate)
        .map(({ by, target }) => ({ by, ...(target === undefined ? {} : { target }) }))
      return [unasked.length === 0 ? item : { ...item, unasked }]
    })
  }
