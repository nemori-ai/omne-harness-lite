import type { Context } from '@deepseek-ai/cordis'
import {
  digestBytes,
  heldEffect,
  publishRefusal,
  scopeOfLayer,
  type CapabilityId,
  type CategoryEffect,
  type PackageReader,
  type PublishStanding,
} from '@omne-harness/assets'
import { ask } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { EXEMPLARS_POINT, type ExemplarItem } from '@omne-harness/plugin-host-local'
import {
  assetCategoriesKey,
  assetManagementKey,
  assetPublishingKey,
} from '@omne-harness/assets-cordis-contract'
import {
  attachExtensionsSource,
  attachReleaseSource,
  type ExtensionsCallSource,
  type ExtensionsFaces,
  type HeldSettings,
  type KeptData,
} from '@omne-harness/assets-tools'
import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionAccess } from '@omne-harness/session-contract'
import { workingDirectoryCallBinding } from '@omne-harness/session-adapters/cordis'
import {
  pinnedFiles,
  type FixedToolRequest,
  type ToolCallDirectory,
  type ToolCallRoot,
} from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { workspaceInstancesKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { tenantActingSettingsKey } from '../governance/tenant-settings-service.ts'
import { settingsSecretItemsKey } from '../settings/index.ts'
import { pluginDataKey, type PluginDataService } from '../plugin-storage/service.ts'
import { publishStandingOf } from '../tenant-assets/held-standing.ts'
import { pinnedDirectory } from '../../entry/tool-requests.ts'
import { classify } from '../authorization/principals.ts'
import { publishedViewReadsOf, readHeldNeed } from '../session-ad03/published-view.ts'
import { admittedDirectory } from '../tool-runtime/environment.ts'
import { heldSettingsOf } from './extension-settings.ts'
import { extensionRevisionOf } from './extension-points.ts'
import { directoryIn, placeIn, type Working } from './workspace-directory.ts'

type Parent = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>

export type ExtensionsPorts = Readonly<{
  faces(): ExtensionsFaces | undefined
  standing(capability: CapabilityId, tenant: string): PublishStanding
  /** Where the call works, admitted now, with the files scope pinned to it: absent when it has none, unavailable when that cannot be asked. */
  workingDirectory(): Promise<Working | 'absent' | 'unavailable'>
  /** The settings of the tenant layer for this call; undefined when they cannot be had now. */
  settings(): HeldSettings | undefined
  pluginData(): KeptData | undefined
  exemplar?(name: string): PackageReader | undefined
  revision(): string | null
}>

/** What one call of OmneExtensions is given. Every answer is for the tenant of the call, whatever a question names. */
export function createExtensionsSource(
  ports: ExtensionsPorts,
  call: Readonly<{ tenant: string; principal: unknown }>,
): ExtensionsCallSource {
  const { tenant, principal } = call
  // The owner of the category tells of its own; of a category whose owner tells nothing, the assets tell.
  const effectOf = (category: string): CategoryEffect | undefined => {
    const faces = ports.faces()
    if (faces === undefined) return undefined
    const told = faces.categories.effectOf(category, tenant)
    if (told !== undefined) return told
    return heldEffect({
      point(named) {
        const listing = faces.categories.describe(named, tenant)
        return listing !== undefined && 'point' in listing ? listing.point : undefined
      },
      async standing(capability) {
        const described = await faces.management.describe({ tenant, principal, capability })
        return described.kind === 'asset' ? described.standing : undefined
      },
    })
  }
  const UNREAD = { kind: 'unavailable', reason: 'the assets cannot be read now' } as const
  const refusedImpact = (capability: CapabilityId) => {
    const refused = publishRefusal(ports.standing(capability, tenant), capability)
    if (refused === undefined) return undefined
    if (refused.kind !== 'invalid')
      return {
        kind: 'unavailable',
        reason: 'whether a wider layer holds this name cannot be read now',
      } as const
    const listing = ports.faces()?.categories.describe(capability.category, tenant)
    const point = listing !== undefined && 'point' in listing ? listing.point : capability.category
    const says = `→ would be refused: ${refused.reason}`
    const line = { mark: '!', of: null, point, key: capability.name, says } as const
    return {
      kind: 'changes',
      lines: [line],
      loads: null,
      advice: 'Publish it under another name.',
    } as const
  }
  return {
    tenant,
    principal,
    faces: () => ports.faces(),
    async directory(path) {
      const working = await ports.workingDirectory()
      return working === 'absent' || working === 'unavailable'
        ? working
        : directoryIn(working, path)
    },
    async place(path, from) {
      const working = await ports.workingDirectory()
      if (working === 'absent' || working === 'unavailable') return { kind: working }
      return placeIn(working, path, from).catch(() => ({ kind: 'unavailable' }) as const)
    },
    impact: {
      of: async input =>
        (input.change === 'publish' ? refusedImpact(input.capability) : undefined) ??
        (await effectOf(input.capability.category)?.impact.of({ ...input, tenant })) ??
        UNREAD,
    },
    placement: {
      of: async input =>
        (await effectOf(input.capability.category)?.placement.of({ ...input, tenant })) ?? UNREAD,
    },
    settings: () => ports.settings(),
    pluginData: () => ports.pluginData(),
    ...(ports.exemplar !== undefined && { exemplar: (name: string) => ports.exemplar?.(name) }),
    revision: () => ports.revision(),
  }
}

function packageOfTextFiles(files: Readonly<Record<string, string>>): PackageReader {
  const entries = Object.entries(files)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, text]) => {
      const bytes = new TextEncoder().encode(text)
      return { path, bytes, digest: digestBytes(bytes) }
    })
  return {
    manifest: async () => ({
      ok: {
        entries: entries.map(({ path, bytes, digest }) => ({
          path,
          bytes: bytes.byteLength,
          digest,
        })),
      },
    }),
    open: async (path, expected) => {
      const found = entries.find(each => each.path === path && each.digest === expected)
      return found !== undefined ? { ok: found.bytes } : { failure: 'entry-not-found' }
    },
  }
}

/** The directory the request pins. The request may be a copy, so the identity of each workspace is read again from its text. */
function pinnedOf(request: FixedToolRequest): ToolCallDirectory | undefined | null {
  const pinned = request.directory
  if (pinned === undefined) return pinned
  const roots: ToolCallRoot[] = []
  for (const { path, workspace } of pinned.roots) {
    if (workspace === null) {
      roots.push({ path, workspace })
      continue
    }
    const parsed = workspaceCodec.parse(String((workspace.id as { text?: unknown }).text))
    if (!parsed.ok) return null
    roots.push({ path, workspace: { ...workspace, id: parsed.value } })
  }
  return { ...pinned, roots }
}

async function admittedIn(
  ctx: Context,
  access: Readonly<{ principal: unknown; tenant: TenantId }>,
  directory: ToolCallDirectory | undefined | null,
): ReturnType<ExtensionsPorts['workingDirectory']> {
  if (directory === undefined) return 'absent'
  if (directory === null) return 'unavailable'
  const admitted = await admittedDirectory(() => ctx.get(workspaceInstancesKey, false), {
    principal: access.principal,
    tenant: access.tenant,
    request: { directory },
  })
  if (!('ok' in admitted)) return 'unavailable'
  return admitted.ok == null ? 'absent' : { path: admitted.ok.path, files: pinnedFiles(directory) }
}

function extensionsPortsOf(
  ctx: Context,
  {
    principal,
    tenant,
    tenantText,
  }: Readonly<{ principal: unknown; tenant: TenantId; tenantText: string }>,
  workingDirectory: ExtensionsPorts['workingDirectory'],
): ExtensionsPorts {
  return {
    faces() {
      const categories = ctx.get(assetCategoriesKey)?.view
      const management = ctx.get(assetManagementKey)?.management
      const publishing = ctx.get(assetPublishingKey)
      return categories === undefined || management === undefined || publishing === undefined
        ? undefined
        : { categories, management, publishing }
    },
    standing: (capability, tenant) => publishStandingOf(ctx, capability, tenant),
    pluginData() {
      const data = ctx.get(pluginDataKey, false) as PluginDataService | undefined
      if (data === undefined) return undefined
      const kept = { kind: 'unavailable' } as const
      return {
        async describe(name) {
          const read = await data.describe(tenantText, name)
          return read.kind === 'done' ? { kind: 'done', ...read.value } : kept
        },
        async clear(name) {
          const cleared = await data.clear(tenantText, name)
          return cleared.kind === 'done' ? { kind: 'done', ...cleared.value } : cleared
        },
      }
    },
    settings() {
      const acting = ctx.get(tenantActingSettingsKey, false)
      const management = ctx.get(assetManagementKey)?.management
      if (acting === undefined || management === undefined) return undefined
      return heldSettingsOf({
        acting,
        principal,
        tenant,
        describe: capability => management.describe({ tenant: tenantText, principal, capability }),
        secrets: () => ctx.get(settingsSecretItemsKey, false),
      })
    },
    workingDirectory,
    exemplar(name) {
      const registry = (ctx.get(dynamisKey, false) as DynamisService | undefined)?.registry()
      if (registry === undefined) return undefined
      const found = ask<ExemplarItem>(
        registry,
        EXEMPLARS_POINT,
        name,
        scopeOfLayer('tenant', tenantText),
      )
      if (found.kind !== 'one' || typeof found.entry.item.files?.['plugin.json'] !== 'string')
        return undefined
      return packageOfTextFiles(found.entry.item.files)
    },
    revision: () => extensionRevisionOf(ctx),
  }
}

/** OmneExtensions acts for the tenant of the call, with its principal; the model gives neither. */
export function bindReleaseExtensions(
  ctx: Context,
  parent: Parent,
  scope: ToolExecutionScope,
): ToolExecutionScope {
  const encoded = tenantCodec.encode(parent.tenant)
  if (!encoded.ok) return scope
  const { principal, tenant } = parent
  const ports = extensionsPortsOf(ctx, { principal, tenant, tenantText: encoded.value }, () =>
    admittedIn(ctx, parent, pinnedOf(parent.request)),
  )
  const source = createExtensionsSource(ports, { tenant: encoded.value, principal })
  return attachExtensionsSource(scope, source)
}

export function attachReleaseExtensions(
  ctx: Context,
  input: Readonly<{ principal: unknown; tenant: TenantId; name: string; signal: AbortSignal }>,
): () => void {
  if (input.name !== 'OmneExtensions') return () => undefined
  const encoded = tenantCodec.encode(input.tenant)
  const work = classify(input.principal)
  if (!encoded.ok || work?.column !== 'work') return () => undefined
  const { principal, tenant } = input
  const session = work.principal.work.work as SessionAccess<unknown>['session']
  const ports = extensionsPortsOf(
    ctx,
    { principal, tenant, tenantText: encoded.value },
    async () => {
      const views = publishedViewReadsOf(ctx)
      if (views === null) return 'unavailable'
      const read = await readHeldNeed(
        views,
        { principal, tenant, session },
        workingDirectoryCallBinding,
      )
      if ('failure' in read) return 'unavailable'
      const placed = pinnedDirectory(read.ok)
      if ('failure' in placed) return 'unavailable'
      return placed.ok.kind === 'pinned' ? admittedIn(ctx, input, placed.ok.directory) : 'absent'
    },
  )
  return attachReleaseSource(
    input.signal,
    createExtensionsSource(ports, { tenant: encoded.value, principal }),
  )
}
