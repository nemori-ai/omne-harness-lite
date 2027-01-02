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
const ALWAYS: readonly string[] = GUEST_TOOL_GATES.gates.map(gate => gate.id)
const GATE_ID = /^[a-z][a-z0-9-]{0,47}$/u
const RULES = `each gate is { id, title, description?, ceiling? }: an id of lower case letters, digits and -, at most 48, once in the item; ${ALWAYS.join(', ')} is always there under its own title, and takes a ceiling alone`

export const permissionDeclarationsContract: Contract = Object.freeze({
  name: PERMISSION_DECLARATIONS_POINT,
  title: '权限声明',
  tree: 'server',
  arity: 'keyed-list',
  keyFrom: null,
  key: 'the capability, <category>/<name>; a plugin writes plugin/<its name>',
  gives:
    "nothing: the item declares the gates of a held capability; a plugin's is { asset, gates }, the gates of its own tools",
  item: Object.freeze({
    kind: 'data',
    fields: Object.freeze({ asset: 'object' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'the gates one holding declares for itself',
      fields: Object.freeze({
        asset: Object.freeze({
          shape: Object.freeze({
            kind: 'object',
            fields: Object.freeze({
              category: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
              name: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
            }),
          }),
          says: 'which holding these gates are for',
        }),
        gates: Object.freeze({
          shape: Object.freeze({
            kind: 'array',
            item: Object.freeze({
              kind: 'object',
              fields: Object.freeze({
                id: Object.freeze({ shape: Object.freeze({ kind: 'text' }) }),
                title: Object.freeze({ shape: Object.freeze({ kind: 'text' }), optional: true }),
                description: Object.freeze({
                  shape: Object.freeze({ kind: 'text' }),
                  optional: true,
                }),
                ceiling: Object.freeze({
                  shape: Object.freeze({ kind: 'literal', values: Object.freeze(['ask']) }),
                  optional: true,
                  says: 'ask: each call asks the person, also in a session that skips asking, and nobody can set it wider; for what spends or cannot be undone (from revision 4)',
                }),
                default: Object.freeze({
                  shape: Object.freeze({ kind: 'json' }),
                  optional: true,
                  says: "not read: the category's gate template gives the default",
                }),
              }),
            }),
          }),
          says: 'one gate for each thing it does that a person may allow or refuse',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish a holding that declares gates, then call one of its tools: the gate it declared is the one asked.',
  resolve: 'conflict',
  binding: 'run',
  onError: `a holding declared twice differently has no gates of its own until one leaves. A plugin's item is not read when it is not for its own tools (${OWN_TOOLS}); a gate in it that breaks the rules (${RULES}) is not one, and the others stand; the server log says which. A default it writes is never read`,
  version: 1,
  revision: 4,
  keys: 'private',
  conformance: null,
  summary:
    "The gates of the capabilities a tenant holds, beside the release's own tools. Read in the scope of the tenant. A plugin declares the gates of its own tools: invoke, and any more it names for the tools that write gate: <id>; each is a permission of the plugin titled as declared, asked by default (invoke is not, for a plugin that needs only ports whose effect is read and names no host to reach); a default it writes is not read, and ceiling ask makes each call ask.",
  example: JSON.stringify({
    point: PERMISSION_DECLARATIONS_POINT,
    key: `${GUEST_TOOL_CATEGORY}/notes`,
    id: 'notes',
    data: {
      asset: { category: GUEST_TOOL_CATEGORY, name: 'notes' },
      gates: [
        ...ALWAYS.map(id => ({ id })),
        { id: 'share', title: '分享笔记', description: '每次把笔记发给别人之前。' },
      ],
    },
  }),
})

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export type DeclaredGate = Readonly<{
  id: string
  title: string
  description?: string
  ceiling?: 'ask'
}>

const oneLine = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() !== '' && !/[\r\n]/u.test(value)

function readGate(
  written: Readonly<Record<string, unknown>>,
  before: readonly DeclaredGate[],
): Readonly<{ gate: DeclaredGate }> | Readonly<{ fault: string }> {
  const { id, title, description, ceiling } = written
  if (typeof id !== 'string' || !GATE_ID.test(id)) return { fault: 'its id is not a gate id' }
  if (before.some(found => found.id === id)) return { fault: 'it is there twice' }
  if (!oneLine(title)) return { fault: 'it has no title of one line' }
  if (description !== undefined && !oneLine(description))
    return { fault: 'its description is not one line' }
  if (ceiling !== undefined && ceiling !== 'ask') return { fault: 'its ceiling is not ask' }
  return {
    gate: {
      id,
      title,
      ...(description === undefined ? {} : { description }),
      ...(ceiling === undefined ? {} : { ceiling }),
    },
  }
}

function readAlways(
  written: Readonly<Record<string, unknown>>,
  before: readonly DeclaredGate[],
): Readonly<{ gate?: DeclaredGate }> | Readonly<{ fault: string }> {
  const { id, title, description, ceiling } = written
  const own = GUEST_TOOL_GATES.gates.find(gate => gate.id === id)
  if (
    own === undefined ||
    (title === undefined && description === undefined && ceiling === undefined)
  )
    return {}
  if (title !== undefined || description !== undefined)
    return { fault: 'it has a title of its own, and takes a ceiling alone' }
  return readGate({ id, title: own.title, description: own.description, ceiling }, before)
}

function gatesOfItem(item: unknown) {
  const written = isRecord(item) && Array.isArray(item['gates']) ? item['gates'] : []
  const gates: DeclaredGate[] = []
  const faults: string[] = []
  for (const [index, gate] of written.entries()) {
    const fields: Readonly<Record<string, unknown>> = isRecord(gate) ? gate : {}
    const id = fields['id']
    const always = typeof id === 'string' && ALWAYS.includes(id)
    const read = always ? readAlways(fields, gates) : readGate(fields, gates)
    if ('gate' in read && read.gate !== undefined) gates.push(read.gate)
    else if ('fault' in read)
      faults.push(`${typeof id === 'string' ? id : `gates[${String(index)}]`}: ${read.fault}`)
  }
  return { gates, faults }
}

const ownKey = (plugin: string) => `${GUEST_TOOL_CATEGORY}/${plugin}`

const isOwn = (key: string, item: unknown, plugin: string): boolean => {
  const asset = isRecord(item) && isRecord(item['asset']) ? item['asset'] : {}
  return (
    key === ownKey(plugin) &&
    `${String(asset['category'])}/${String(asset['name'])}` === ownKey(plugin)
  )
}

/** The gates a plugin declares for its own tools, read from the data its manifest puts at the point; invoke is among them only with a ceiling. */
export function declaredToolGates(
  plugin: string,
  placed: readonly Readonly<{ key: string; data: unknown }>[],
): readonly DeclaredGate[] {
  const own = placed.find(({ key, data }) => isOwn(key, data, plugin))
  return own === undefined ? [] : gatesOfItem(own.data).gates
}

/** Why the item a plugin put does not declare the gates of its tools as written; null when every gate in it is one. */
export function pluginItemFault(key: string, item: unknown, plugin: string): string | null {
  if (!isOwn(key, item, plugin)) return OWN_TOOLS
  const { faults } = gatesOfItem(item)
  return faults.length === 0 ? null : `${faults.join('; ')} (${RULES})`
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

export type DeclarationRefusal = Readonly<{
  reason: 'lease-budget' | 'item-budget' | 'registration' | 'unadopted'
  room?: Readonly<{ taken: number; by: readonly string[] }>
}>
export type DeclarationState =
  | Readonly<{ kind: 'registered' | 'not-held' | 'unreadable' | 'unsupported' }>
  | Readonly<{ kind: 'pending'; settled?: Promise<void> }>
  | (Readonly<{ kind: 'refused' }> & DeclarationRefusal)
export type DeclarationStateRead = (
  capability: Readonly<{ category: string; name: string }>,
) => Promise<DeclarationState>

export const releaseToolHolding = (tool: string): string => `harness.preinstalled.tool.${tool}`

export function releasedDeclaration(entry: ToolReleaseEntry): PermissionDeclaration {
  return {
    asset: toolCapability(entry.asset.name),
    definition: entry.asset.adoption,
    governance: entry.governance,
    holdingRef: releaseToolHolding(entry.asset.name),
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
