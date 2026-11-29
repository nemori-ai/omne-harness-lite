import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { canonicalText } from '@omne-harness/authorization'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { pluginOfFiber } from '@omne-harness/plugin-protocol'
import { GUEST_TOOL_CATEGORY, GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import type { SettingsTarget } from '@omne-harness/settings'
import type { ToolReleaseEntry } from './tool-release-manifest.ts'
import { releaseOf, type ToolRelease } from './tool-release.ts'
import { heldPermissionDeclarations } from '../rows/tool-host/held-definitions.ts'

export type CapabilityIdentity = Readonly<{ category: string; name: string }>

export type PermissionDeclaration = Readonly<{
  asset: CapabilityIdentity
  /** The one definition the declaration stands for; null when the capability's definition varies. */
  definition: ToolReleaseEntry['asset']['adoption'] | null
  governance: ToolReleaseEntry['governance']
  holdingRef: string
  tenantRef: string | null
  /** No storage publishes this declaration: a gate has its declared default and what the session holds. */
  unpublished?: true
}>

export const TOOL_CATEGORY = 'tool'

export function toolCapability(name: string): CapabilityIdentity {
  return { category: TOOL_CATEGORY, name }
}

export const PERMISSION_DECLARATIONS_POINT = 'governance.permission-declarations'

const OWN_TOOLS = `a plugin declares for its own tools alone: ${GUEST_TOOL_CATEGORY}/<its name>`
const FIXED_GATES = GUEST_TOOL_GATES.gates.map(gate => gate.id)
const GATES_FIXED = `the gates of the category ${GUEST_TOOL_CATEGORY} are fixed: ${FIXED_GATES.join(', ')}`

export const permissionDeclarationsContract: Contract = Object.freeze({
  name: PERMISSION_DECLARATIONS_POINT,
  title: '权限声明',
  tree: 'server',
  arity: 'keyed-list',
  keyFrom: null,
  key: 'the capability, <category>/<name>; a plugin writes plugin/<its name>',
  gives:
    "nothing: the item declares the gates of a held capability; a plugin's is { asset, gates }, the gates of its own tools",
  item: Object.freeze({ kind: 'data', fields: Object.freeze({ asset: 'object' }) }),
  resolve: 'conflict',
  binding: 'run',
  onError: `a holding declared twice differently has no gates of its own until one leaves. A plugin's item is not read when it is not for its own tools (${OWN_TOOLS}) or names other gates (${GATES_FIXED}); the server log says which. A default it writes is never read`,
  version: 1,
  revision: 2,
  keys: 'private',
  conformance: null,
  summary:
    "The gates of the capabilities a tenant holds, beside the release's own tools. Read in the scope of the tenant. A plugin declares the gates of its own tools; that is the one declaration of them, and its defaults are the ones the gate template of the category plugin gives (invoke: ask).",
  example: JSON.stringify({
    point: PERMISSION_DECLARATIONS_POINT,
    key: `${GUEST_TOOL_CATEGORY}/notes`,
    id: 'notes',
    data: {
      asset: { category: GUEST_TOOL_CATEGORY, name: 'notes' },
      gates: FIXED_GATES.map(id => ({ id })),
    },
  }),
})

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Why the item a plugin put does not declare the gates of its tools; null when it does. */
export function pluginItemFault(key: string, item: unknown, plugin: string): string | null {
  const asset = isRecord(item) && isRecord(item['asset']) ? item['asset'] : {}
  const own = `${GUEST_TOOL_CATEGORY}/${plugin}`
  if (key !== own || `${String(asset['category'])}/${String(asset['name'])}` !== own)
    return OWN_TOOLS
  const gates = isRecord(item) && Array.isArray(item['gates']) ? item['gates'] : []
  const ids = gates.map(gate => (isRecord(gate) ? gate['id'] : undefined))
  const same = ids.length === FIXED_GATES.length && FIXED_GATES.every(id => ids.includes(id))
  return same ? null : GATES_FIXED
}

const told = new WeakSet<object>()

/** A plugin's item adds no declaration: a right one stands for the template's, which the governance put; a wrong one is said once. */
function heard(ctx: Context, key: string, item: unknown, plugin: string): readonly [] {
  const fault = pluginItemFault(key, item, plugin)
  if (fault === null || !isRecord(item) || told.has(item)) return []
  told.add(item)
  ctx.logger('governance').warn('plugin %s put %s; it is not read: %s', plugin, key, fault)
  return []
}

/** Puts the declaration in the scope of its tenant; the answer takes it back. */
export function registerPermissionDeclaration(
  ctx: Context,
  declaration: PermissionDeclaration,
): () => void {
  const tree = ctx.get(dynamisKey) as DynamisService
  const { asset, holdingRef, tenantRef } = declaration
  const scope = tenantRef === null ? deployment : scopeOfLayer('tenant', tenantRef)
  const key = `${asset.category}/${asset.name}`
  const digest = canonicalText({ ...declaration, unpublished: declaration.unpublished === true })
  return tree.put(() => [
    {
      point: PERMISSION_DECLARATIONS_POINT,
      key,
      id: holdingRef,
      scope,
      rank: 0,
      digest,
      item: declaration,
    },
  ])
}

export function releasedDeclaration(entry: ToolReleaseEntry): PermissionDeclaration {
  return {
    asset: toolCapability(entry.asset.name),
    definition: entry.asset.adoption,
    governance: entry.governance,
    holdingRef: `harness.preinstalled.tool.${entry.asset.name}`,
    tenantRef: null,
  }
}

export function registeredPermissionDeclarations(
  ctx: Context,
  tenantRef: string,
): readonly PermissionDeclaration[] {
  const tree = ctx.get(dynamisKey) as DynamisService | undefined
  const scope = scopeOfLayer('tenant', tenantRef)
  const read = tree && list(tree.registry(), PERMISSION_DECLARATIONS_POINT, null, scope)
  if (read?.kind !== 'read') return []
  return read.items.flatMap(({ entry, holders }) => {
    if (entry.scope.length === 0) return []
    const plugin = holders.map(holder => pluginOfFiber(holder.fiber)).find(Boolean)
    if (plugin !== undefined) return heard(ctx, entry.key, entry.item, plugin)
    const item = entry.item as PermissionDeclaration
    return item.tenantRef === tenantRef ? [item] : []
  })
}

export function governedDeclarations(
  release: ToolRelease | undefined,
  declared: readonly PermissionDeclaration[],
): readonly PermissionDeclaration[] {
  return [
    ...(release?.kind === 'trusted' ? release.manifest.entries.map(releasedDeclaration) : []),
    ...declared,
  ]
}

export function permissionDeclarationsOf(
  ctx: Context,
  tenantRef: string,
): readonly PermissionDeclaration[] {
  return [
    ...governedDeclarations(releaseOf(ctx), registeredPermissionDeclarations(ctx, tenantRef)),
    ...heldPermissionDeclarations(ctx, tenantRef),
  ]
}

export function tenantPermissionDeclarations(
  ctx: Context,
  tenant: TenantId,
): readonly PermissionDeclaration[] {
  const tenantRef = tenantCodec.encode(tenant)
  return tenantRef.ok ? permissionDeclarationsOf(ctx, tenantRef.value) : []
}

export function declarationTarget(
  declaration: PermissionDeclaration,
  tenantRef: string,
): SettingsTarget {
  return { kind: 'asset', holdingRef: declaration.holdingRef, scopeRef: tenantRef }
}

export function declarationOfTarget(
  declarations: readonly PermissionDeclaration[],
  target: SettingsTarget,
): PermissionDeclaration | undefined {
  const matches = declarations.filter(
    entry => canonicalText(declarationTarget(entry, target.scopeRef)) === canonicalText(target),
  )
  return matches.length === 1 ? matches[0] : undefined
}
