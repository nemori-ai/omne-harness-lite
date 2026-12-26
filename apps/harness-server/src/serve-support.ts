import type { Context, Plugin } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { ConfigError } from './config-schema.ts'
import type { ContactEvidence } from './contact-evidence.ts'
import { HOST_ROW_NAMES, loadEntryHostRows, withEntryRows } from './entry/host-rows.ts'
import { createStubPlugin as stubPlugin } from './s0/stub-plugin.ts'
import { hostTime, holdRunTime } from './entry/time.ts'
import { validateFactoryRows } from './loader.ts'
import { checkModelRowConsistency } from './model/consistency.ts'
import { checkRunLength } from './assembly/run-length.ts'
import { loadTree, type ResolvedTree } from './plugin-tree.ts'
import { PLACEHOLDER_SWAP, STUB_EXPORT, type Profile } from './profile.ts'
import { RELEASE_ALLOWLIST, loadReleasePlugins } from './release-plugins.ts'
import { declaredParts, S0AssemblyLifecycleService, S0_ASSEMBLY_LIFECYCLE_KEY } from './row.ts'
import { telemetryFactoryBindings, type TelemetryBinding } from './rows/telemetry/index.ts'
import { holdListing } from './entry/official-listing.ts'
import { listingAmong } from './official-rows.ts'
import { rowsOfRole } from './roles.ts'
import type { RunServeOptions } from './run.ts'
import type { Trust } from './trust.ts'
import type {
  EntryEnv,
  LifecycleHandle,
  PluginRow,
  RowId,
  RowManifest,
  ServiceName,
  StopResult,
} from './types.ts'
import { isDirectoryRow, pluginRows } from './types.ts'
import type { RowSpec } from './loader.ts'

const HOST_FACTORY_BINDINGS: Readonly<Record<string, string>> = {
  executionHost: 'execution-host',
}

type ExecutionHostBinding = Readonly<{
  plugin: Plugin.Object
  parseConfig: (value: unknown) => unknown
}>

export type Probes = { started: string[]; applied: string[] }

const SETTLED: StopResult = { kind: 'settled' }
export const NO_MANIFEST: RowManifest = {
  provides: [],
  injects: [],
  phase: null,
  sameProviderGroup: null,
}
const StopConfig = z.object({
  startBehavior: z.enum(['settle', 'fail']).optional(),
  stopBehavior: z.enum(['settle', 'hang']).optional(),
})

export function stubRowPlugin(id: RowId, manifest: RowManifest, probes: Probes): Plugin.Object {
  const stub = stubPlugin({
    id,
    manifest,
    hooks: {
      observe: event => {
        if (event.kind === 'applied') probes.applied.push(id)
      },
    },
  }) as Plugin.Object
  const phase = manifest.phase
  return {
    name: id,
    inject:
      phase === null ? [...manifest.injects] : [...manifest.injects, S0_ASSEMBLY_LIFECYCLE_KEY],
    apply: async (ctx, config) => {
      await stub.apply(ctx, config)
      if (phase === null) return
      const { startBehavior, stopBehavior } = StopConfig.parse(config ?? {})
      const handle: LifecycleHandle = {
        phase,
        row: id,
        start: async () => {
          if (startBehavior === 'fail') throw new Error(`stub start failed: ${id}`)
        },
        stop: () =>
          stopBehavior === 'hang' ? new Promise<StopResult>(() => {}) : Promise.resolve(SETTLED),
      }
      ;(ctx.get(S0_ASSEMBLY_LIFECYCLE_KEY) as S0AssemblyLifecycleService).register(handle)
    },
  }
}

export function declaredRowPlugin(
  id: RowId,
  wrapper: Plugin.Object,
  probes: Probes,
): Plugin.Object {
  return {
    ...wrapper,
    apply: (ctx, config) => {
      probes.applied.push(id)
      return wrapper.apply(ctx, config)
    },
  }
}

export function rowSpecOf(
  row: PluginRow,
  profile: Profile,
  manifests: ReadonlyMap<RowId, RowManifest>,
  probes: Probes,
): RowSpec {
  if (row.plugin === STUB_EXPORT) {
    const manifest = manifests.get(row.id) ?? NO_MANIFEST
    return {
      row,
      manifest,
      plugin: stubRowPlugin(row.id, manifest, probes),
      implementation: 's0-double',
      swap: PLACEHOLDER_SWAP,
    }
  }
  const declared = profile.declarations.get(row.plugin)
  if (declared === undefined)
    throw new ConfigError('unknown-plugin', `plugin "${row.plugin}" carries no row declaration`)
  const { declaration, plugin } = declared
  return {
    row,
    ...declaredParts(declaration),
    plugin: declaredRowPlugin(row.id, plugin, probes),
    shipped: plugin,
  }
}

export function parseFactoryConfigs(
  rows: readonly PluginRow[],
  factories: Readonly<{ executionHost: ExecutionHostBinding; telemetry: TelemetryBinding }>,
): void {
  for (const row of rows) {
    if (row.plugin === 'executionHost') factories.executionHost.parseConfig(row.config)
    if (row.plugin === 'telemetry') factories.telemetry.parseConfig(row.config)
  }
}

/** The entry's environment for this run; the one time of the run is held on its root for the rows. */
export function entryEnvOf(root: Context, trust: Trust, options: RunServeOptions): EntryEnv {
  const time = options.time ?? hostTime()
  holdRunTime(root, time)
  return {
    stateRoot: options.stateRoot,
    readTrusted: name => trust.contextForName(root, name),
    once: createOnce(),
    time,
  }
}

function createOnce(): EntryEnv['once'] {
  const made = new Map<symbol, { create: () => unknown; value: unknown }>()
  return <T>(key: symbol, create: () => T): T => {
    const hit = made.get(key)
    if (hit === undefined) {
      const value = create()
      made.set(key, { create, value })
      return value
    }
    if (hit.create !== create)
      throw new Error(`entry env: ${String(key)} was first created by a different function`)
    return hit.value as T
  }
}

export function placeholderNames(
  rows: readonly RowSpec[],
  profile: Profile,
  manifests: ReadonlyMap<RowId, RowManifest>,
  registry: ReadonlySet<ServiceName>,
): ServiceName[] {
  const providedByRows = new Set<ServiceName>([
    ...[...manifests.values()].flatMap(m => m.provides),
    ...[...profile.declarations.values()].flatMap(d => d.declaration.manifest.provides),
  ])
  const wantedByReal = new Set(
    rows.filter(r => r.implementation !== 's0-double').flatMap(r => r.manifest.injects),
  )
  const wantedByDoubles = rows
    .filter(r => r.implementation === 's0-double')
    .flatMap(r => r.manifest.injects)
  return [...new Set(wantedByDoubles)].filter(
    name => !providedByRows.has(name) && !registry.has(name) && !wantedByReal.has(name),
  )
}

type AssembledTree =
  | Readonly<{
      tree: ResolvedTree
      rows: RowSpec[]
      /** What the release checks made of the configuration, and what the official Plugins of it bring, given to the root of this process. */
      prepareRoot: (root: Context) => void
    }>
  | Readonly<{ code: string; message: string }>

const nothingToPrepare = (): void => undefined

/** The rows this process assembles, or the configuration error that stops it. */
export async function assembledTree(
  options: RunServeOptions,
  profile: Profile,
  manifests: ReadonlyMap<RowId, RowManifest>,
  probes: Probes,
  bindings: Readonly<{ executionHost: ExecutionHostBinding; telemetry: TelemetryBinding }>,
): Promise<AssembledTree> {
  try {
    validateFactoryRows({
      distribution: options.distribution,
      operator: options.operator,
      allowlist: profile.allowlist,
      bindings: { ...HOST_FACTORY_BINDINGS, ...telemetryFactoryBindings },
    })
    const tree = loadTree(options.distribution, options.operator, profile.allowlist)
    const official = pluginRows(tree.rows)
    checkModelRowConsistency(official)
    checkRunLength(official)
    const checked =
      options.role === 'storage'
        ? nothingToPrepare
        : (await import('./release-checks.ts')).checkRelease(official)
    parseFactoryConfigs(official, bindings)
    const selected =
      options.role === undefined
        ? official
        : rowsOfRole(options.role, official, options.stateRoot, options.slot, options.distribution)
    const listing = listingAmong(
      selected.map(({ plugin }) => profile.declarations.get(plugin)?.plugin),
    )
    return {
      tree,
      rows: selected.map(row => rowSpecOf(row, profile, manifests, probes)),
      prepareRoot(root) {
        checked(root)
        holdListing(root, listing)
      },
    }
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    return { code: error.code, message: error.message }
  }
}

const EXTERNAL_OFFER_EXPORTS = [
  'assetCategoriesRow',
  'dynamisRow',
  'identityRow',
  'serverEntryRow',
  'sessionProviderRow',
  'tenantAssetsRow',
] as const

export async function resolveServePlugins(
  options: RunServeOptions,
  evidence: ContactEvidence,
): Promise<Readonly<Record<string, unknown>> | Readonly<{ code: string; message: string }>> {
  let neededNames: ReadonlySet<string>
  if (options.plugins !== undefined) {
    const names = new Set(Object.keys(options.plugins))
    const hostNames = HOST_ROW_NAMES.filter(name => names.has(name))
    const [defaults, hostRows] = await Promise.all([
      loadReleasePlugins(hostNames),
      loadEntryHostRows(evidence, new Set(hostNames)),
    ])
    return withEntryRows(options.plugins, defaults, hostRows)
  }
  const allowlist = [
    ...RELEASE_ALLOWLIST,
    ...Object.keys(options.extraPlugins ?? {}),
    'executionHost',
    'telemetry',
  ]
  try {
    validateFactoryRows({
      distribution: options.distribution,
      operator: options.operator,
      allowlist,
      bindings: { ...HOST_FACTORY_BINDINGS, ...telemetryFactoryBindings },
    })
    const tree = loadTree(options.distribution, options.operator, allowlist)
    const official = pluginRows(tree.rows)
    const selected =
      options.role === undefined
        ? official
        : rowsOfRole(options.role, official, options.stateRoot, options.slot, options.distribution)
    const hasExternal = tree.rows.some(isDirectoryRow)
    const hasStub = selected.some(row => row.plugin === 'stubPlugin')
    neededNames = hasStub
      ? new Set(RELEASE_ALLOWLIST)
      : new Set([
          'stubPlugin',
          ...selected.map(row => row.plugin),
          ...(hasExternal ? EXTERNAL_OFFER_EXPORTS : []),
        ])
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    return { code: error.code, message: error.message }
  }
  const [loadedRelease, hostRows] = await Promise.all([
    loadReleasePlugins(neededNames),
    loadEntryHostRows(evidence, new Set(HOST_ROW_NAMES.filter(name => neededNames.has(name)))),
  ])
  const defaults = { ...loadedRelease, ...options.extraPlugins }
  return withEntryRows(defaults, loadedRelease, hostRows)
}
