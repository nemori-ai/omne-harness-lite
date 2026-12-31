import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer, type CategoryView } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import {
  CATALOG,
  ask,
  catalogContract,
  list,
  lockOver,
  type Contract,
  type Registry,
  type Scope,
} from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  GUEST_FORMS_POINT,
  PORTS_POINT,
  listedPlugins,
  type GuestFormItem,
  type KnownPoint,
  type PluginEffectPorts,
} from '@omne-harness/plugin-host-local'
import type { PointRules } from '@omne-harness/plugin-protocol'
import { consentOfPort, consentsOf } from '../../entry/plugin-consents.ts'
import { pluginReportsKey, type PluginReportsService } from '../plugin-access/reports-service.ts'
import { pluginServerKey, type PluginServerService } from '../plugin-server/service.ts'
import { tenantAssetsKey, type TenantAssetsService } from '../tenant-assets/service.ts'
import { heldPluginPorts } from './held-ports.ts'

// A point of no category whose host gave a guest form takes the data of a member too.
function formOf(registry: Registry | undefined, name: string, made: string, asker: Scope) {
  if (made !== 'none' || registry === undefined) return {}
  const answer = ask<Partial<GuestFormItem>>(registry, GUEST_FORMS_POINT, name, asker)
  if (answer.kind !== 'one') return {}
  const gives = answer.entry.item.gives
  return {
    form: true as const,
    ...(typeof gives === 'string' && { codeGives: gives }),
  }
}

/** The points of the server tree, the catalog first: a category's point takes what the category is made from, another what it declared. */
export function serverPointsOf(
  registry: Registry | undefined,
  categories: Pick<CategoryView, 'atPoint'> | undefined,
  tenant: string,
): readonly KnownPoint[] {
  const asker = scopeOfLayer('tenant', tenant)
  const declared =
    registry === undefined ? undefined : list<Contract>(registry, CATALOG, null, asker)
  if (declared?.kind !== 'read') return []
  const contracts = [catalogContract, ...declared.items.map(({ entry }) => entry.item)]
  return contracts.map((contract): KnownPoint => {
    const { name, item, binding, scopes, title } = contract
    const category = categories?.atPoint(name, tenant)
    const made = category !== undefined && 'creation' in category ? category.creation : 'none'
    const takes = made === 'none' ? (item.kind === 'data' ? 'data' : 'code') : made
    const shut = made === 'none' && scopes !== undefined && scopes !== 'all'
    const closed = shut ? { closed: { why: scopes.why, note: scopes.note } } : {}
    const when = binding === 'run' ? 'running' : 'build'
    const form = formOf(registry, name, made, asker)
    const rules = made === 'none' ? { rules: contract as unknown as PointRules } : {}
    const version = `${String(contract.version)}.${String(contract.revision)}`
    return { name, side: 'server', takes, when, title, version, ...closed, ...form, ...rules }
  })
}

function keysAtPoint(ctx: Context, point: string, tenant: string): readonly string[] {
  const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
  if (registry === undefined) return []
  const read = list(registry, point, null, scopeOfLayer('tenant', tenant))
  return read.kind === 'read' ? read.items.map(({ entry }) => entry.key) : []
}

/** What the Plugin category asks of this tree to tell of its own. Each is read at the call, not held. */
export function pluginEffectPorts(ctx: Context): PluginEffectPorts {
  const assets = (): TenantAssetsService | undefined =>
    ctx.get(tenantAssetsKey) as TenantAssetsService | undefined
  return {
    async listed(tenant) {
      const held = assets()
      if (held === undefined) return { kind: 'unavailable' }
      return listedPlugins(heldPluginPorts(held), tenant)
    },
    serverPoints: tenant =>
      serverPointsOf(
        (ctx.get(dynamisKey) as DynamisService | undefined)?.registry(),
        ctx.get(assetCategoriesKey)?.view,
        tenant,
      ),
    serverPorts: tenant => keysAtPoint(ctx, PORTS_POINT, tenant),
    serverProtocols: tenant => keysAtPoint(ctx, 'access.protocols', tenant),
    // The clients report to the process that holds the tenant; a session may run in another.
    clients: async tenant => {
      const reports = ctx.get(pluginReportsKey) as PluginReportsService | undefined
      const held = await reports?.heldReportsOf(tenant)
      return held === 'unavailable' ? undefined : held
    },
    server: tenant => {
      const loading = ctx.get(pluginServerKey) as PluginServerService | undefined
      return loading === undefined ? null : loading.standing(tenant)
    },
    failures: (tenant, name) =>
      (ctx.get(pluginServerKey) as PluginServerService | undefined)?.failures(tenant, name),
    consents: manifest => consentsOf(manifest, consentOfPort(ctx)).map(({ title }) => title),
    lockedBy: (tenant, point, key, id) => {
      const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
      if (registry === undefined) return undefined
      return lockOver(registry, point, key, id, scopeOfLayer('tenant', tenant))?.fiber
    },
  }
}
