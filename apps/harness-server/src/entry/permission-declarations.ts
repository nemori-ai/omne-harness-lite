import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { canonicalText } from '@omne-harness/authorization'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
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
  onError: 'a holding declared twice differently has no gates of its own until one leaves',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  summary:
    "The gates of the capabilities a tenant holds, beside the release's own tools. Read in the scope of the tenant; the default of each gate is the category's, never the declaration's.",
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

export function registeredPermissionDeclarations(
  ctx: Context,
  tenantRef: string,
): readonly PermissionDeclaration[] {
  const tree = ctx.get(dynamisKey) as DynamisService | undefined
  const scope = scopeOfLayer('tenant', tenantRef)
  const read =
    tree && list<PermissionDeclaration>(tree.registry(), PERMISSION_DECLARATIONS_POINT, null, scope)
  if (read?.kind !== 'read') return []
  return read.items.map(({ entry }) => entry.item).filter(item => item.tenantRef === tenantRef)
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
