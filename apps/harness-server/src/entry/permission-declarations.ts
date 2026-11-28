import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { deployment, list, type Contract, type Placed } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { canonicalText } from '@omne-harness/authorization'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { heldOf } from '@omne-harness/plugin-protocol'
import type { SettingsTarget } from '@omne-harness/settings'
import { GUEST_TOOL_CATEGORY } from '@omne-harness/tool-host-local'
import type { ToolReleaseEntry } from './tool-release-manifest.ts'
import { toolPermissionReleaseSchema } from './tool-permission-release.ts'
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

export const permissionDeclarationsContract: Contract = Object.freeze({
  name: PERMISSION_DECLARATIONS_POINT,
  title: '权限声明',
  tree: 'server',
  arity: 'keyed-list',
  keyFrom: null,
  key: 'the capability, <category>/<name>; one item per holding',
  gives: 'nothing: the item is the declaration of the gates a held capability has',
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ asset: 'object', governance: 'object', holdingRef: 'string' }),
  }),
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a holding declared twice differently has no gates of its own until one leaves. A declaration a plugin put that is not well formed, or is not for the capability of that plugin, is not read',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    "The gates of the capabilities a tenant holds, beside the release's own tools. Read in the scope of the tenant; the default of each gate is the category's, never the declaration's.",
  example: JSON.stringify({
    point: PERMISSION_DECLARATIONS_POINT,
    key: 'plugin/notes',
    id: 'notes',
    data: {
      asset: { category: 'plugin', name: 'notes' },
      governance: {
        declaration: {
          reference: {
            ownerId: 'notes',
            definitionId: 'notes',
            version: '1',
            digest: '0'.repeat(64),
          },
          origin: { kind: 'asset', assetId: 'notes', releaseRef: '1' },
          settings: [],
          permissions: [],
          enforcementBindings: [],
        },
        interpretations: [],
      },
      holdingRef: 'notes',
    },
  }),
})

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

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const shapes = new WeakMap<object, PermissionDeclaration | null>()

function shapedBy(entry: Placed<unknown>): PermissionDeclaration | undefined {
  const { item, key, id } = entry
  if (!isRecord(item) || !isRecord(item['asset'])) return undefined
  const { category, name } = item['asset']
  const holdingRef = item['holdingRef']
  if (typeof category !== 'string' || typeof name !== 'string') return undefined
  if (key !== `${category}/${name}` || id !== holdingRef || typeof holdingRef !== 'string')
    return undefined
  const governance = toolPermissionReleaseSchema.safeParse(item['governance'])
  if (!governance.success) return undefined
  const asset = { category, name }
  return { asset, definition: null, governance: governance.data, holdingRef, tenantRef: null }
}

/** A declaration a plugin put, as the governance reads it: well formed, and for the tools of that plugin alone. */
function pluginDeclaration(
  entry: Placed<unknown>,
  plugins: ReadonlyMap<string, string>,
  tenantRef: string,
): PermissionDeclaration | undefined {
  const known = shapes.get(entry.item as object)
  const shaped = known === undefined ? shapedBy(entry) : (known ?? undefined)
  if (known === undefined && isRecord(entry.item)) shapes.set(entry.item, shaped ?? null)
  if (shaped === undefined || shaped.asset.category !== GUEST_TOOL_CATEGORY) return undefined
  const own = [...plugins.keys()].every(plugin => plugin === shaped.asset.name)
  return own ? { ...shaped, tenantRef } : undefined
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
    const plugins = heldOf(holders.map(holder => holder.fiber))
    if (plugins.size > 0) return pluginDeclaration(entry, plugins, tenantRef) ?? []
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
