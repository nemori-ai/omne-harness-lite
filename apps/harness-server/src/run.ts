import { Context, type Plugin } from '@deepseek-ai/cordis'
import { ConfigError } from './config-schema.ts'
import { flushCompileCache } from './compile-cache.ts'
import { createHostFilesRuntime, type HostFilesRuntime } from './host-files.ts'
import { loadReleaseEntryObjects, loadStorageEntryObjects } from './entry/lazy.ts'
import type { BrowserSource } from './rows/execution-host/browser.ts'
import {
  createExecutionHostBinding,
  systemSources,
  type HostSources,
  type ScreenChoice,
} from './rows/execution-host/index.ts'
import { createTelemetryBinding } from './rows/telemetry/index.ts'
import { installToolResultDisclosure } from './model/tool-result-disclosure.ts'
import { RELEASE_ALLOWLIST } from './release-plugins.ts'
import { recordLineWriter, lineWriter, type S0Record, type TextSink } from './record-writer.ts'
import { wayOf, type SwapWay } from '@omne-harness/assembly'
import { RowSupervisor } from '@omne-harness/assembly-cordis/cordis'
import {
  durabilityLevels,
  probeDurableFiles,
  serveStorage,
  type StorageAsks,
} from '@omne-harness/sqlite-provider'
import { storageHostKey } from '@omne-harness/sql-contract/cordis'
import type { SqlStorage } from '@omne-harness/sql-contract'
import { rmSync } from 'node:fs'
import type { StorageHostAdapter } from './entry/storage-host.ts'
import { rolePaths } from './local/platform-paths.ts'
import { S0AssemblyLifecycleService, S0_ASSEMBLY_LIFECYCLE_KEY } from './row.ts'
import { rowOrder, startOrderOf, stopOrderOf } from './row-order.ts'
import { serveUntilStop } from './serve-watch.ts'
import {
  assembledTree,
  declaredRowPlugin,
  entryEnvOf,
  NO_MANIFEST,
  placeholderNames,
  type Probes,
  resolveServePlugins,
  stubRowPlugin,
} from './serve-support.ts'
import {
  createSessionWorkPrincipals,
  disposeRow,
  disposeTree,
  startTree,
  type EntryObject,
  describeDiagnostic,
  type RowSpec,
  type StartResult,
} from './loader.ts'
import { loadTree, type ResolvedTree } from './plugin-tree.ts'
import { externalSection, externalStart, offeredBy, type ExternalStart } from './external-rows.ts'
import { createExternals } from './external-live.ts'
import { s0Profile, serveProfile } from './profile.ts'
import { LAST_FALL_KEY, takeLastFall } from './process-fall.ts'
import { PUBLISHER_KEYS_KEY } from './publisher-keys.ts'
import { inTransit, stopOf, type LoadedRow } from './readiness.ts'
import { openState } from './state-open.ts'
import { stampState } from './state-stamp.ts'
import { disposeWithin, monotonicClock, runShutdown, type RowSupervision } from './shutdown.ts'
import { refusedInstance, type Instance } from './state-instance.ts'
import type { StateLock } from './state-lock.ts'
import { holdUnitEvidence, lockEvidence, UnitEvidence } from './contact-evidence.ts'
import { unitLeases } from './unit-leases.ts'
import { prepareStartupDirectory, treeDirectoryFile } from './startup-directory.ts'
import {
  answerDirectoryAsks,
  keepTenantDirectory,
  TENANT_DIRECTORY_TOPIC,
} from './rows/session-storage/directory.ts'
import { createTrust, type Trust } from './trust.ts'
import type {
  EntryEnv,
  EntryTime,
  EntryObjectModule,
  Implementation,
  LifecycleHandle,
  LifecyclePhase,
  RowId,
  RowManifest,
  Role,
  ServiceName,
  ShutdownReport,
  PluginRow,
  Visibility,
} from './types.ts'
import { isDirectoryRow, pluginRows, type TreeRow } from './types.ts'

export { recordLineWriter, lineWriter, type S0Record, type TextSink }

function sealedAfterShutdownResult(
  write: (record: S0Record) => void,
  stderr: (line: string) => void,
): (record: S0Record) => void {
  let sealed = false
  return record => {
    if (sealed) {
      stderr(JSON.stringify(record))
      return
    }
    write(record)
    if (record.kind === 'shutdown-result') sealed = true
  }
}

export type RunS0Options = Readonly<{
  distribution: unknown
  operator?: unknown
  readinessTimeoutMs: number
  shutdownDeadlineMs: number
  write: (record: S0Record) => void
  stderr: (line: string) => void
  omitEntryObjects?: readonly ServiceName[]
  manifests?: ReadonlyMap<RowId, RowManifest>
  visibility?: Visibility
}>

export type S0Result = Readonly<{
  exitCode: 0 | 2 | 3 | 4 | 5
  barrierCalls: number
  startedRows: readonly string[]
  appliedRows: readonly string[]
}>

class ProbedRegistry extends RowSupervisor<LifecycleHandle, ShutdownReport> {
  readonly #started: string[]

  constructor(started: string[]) {
    super({ clock: monotonicClock })
    this.#started = started
  }

  override add(handle: LifecycleHandle): () => void {
    const { start } = handle
    if (start === undefined) return super.add(handle)
    return super.add({
      ...handle,
      start: async () => {
        this.#started.push(handle.row)
        await Reflect.apply(start, handle, [])
      },
    })
  }
}

function entryNames(manifests: ReadonlyMap<RowId, RowManifest>): ServiceName[] {
  const provided = new Set([...manifests.values()].flatMap(m => m.provides))
  const wanted = [...manifests.values()].flatMap(m => m.injects)
  return [...new Set(wanted.filter(name => !provided.has(name)))]
}

const BINDINGS_NAME = 's0.sessionPrincipalBindings'
const ISSUER_NAME = 's0.principalIssuer'
const WORK_NAME = 's0.sessionWorkPrincipals'

function treeRecords(
  tree: ResolvedTree,
  visible: (row: RowId) => readonly ServiceName[],
  implementationOf: (row: RowId) => Implementation,
  describe: (row: PluginRow) => Readonly<Record<string, unknown>> = () => ({}),
): S0Record[] {
  return [
    ...tree.rows.map((row): S0Record =>
      isDirectoryRow(row)
        ? { kind: 'tree', id: row.id, directory: row.directory, source: row.source, external: true }
        : {
            kind: 'tree',
            id: row.id,
            plugin: row.plugin,
            source: row.source,
            configSource: row.source,
            visible: visible(row.id),
            visibleSource: 'release-code',
            implementation: implementationOf(row.id),
            ...describe(row),
          },
    ),
    ...tree.disabled.map((row): S0Record => ({
      kind: 'tree',
      id: row.id,
      disabled: true,
      source: row.source,
    })),
  ]
}

function finalExitCode(
  startCode: 0 | 3 | 4,
  overall: 'settled' | 'incomplete',
): S0Result['exitCode'] {
  if (startCode !== 0) return startCode
  return overall === 'settled' ? 0 : 5
}

function expectedPhases(rows: readonly RowSpec[]): Map<RowId, LifecyclePhase> {
  const expected = new Map<RowId, LifecyclePhase>()
  for (const { row, manifest } of rows) {
    if (manifest.phase !== null) expected.set(row.id, manifest.phase)
  }
  return expected
}

function trustFor(visibility: Visibility): Trust {
  return createTrust(
    [...new Set([...visibility.values()].flat())].map(name => ({ id: name, names: [name] })),
    visibility,
  )
}

export async function runS0(options: RunS0Options): Promise<S0Result> {
  const { write, stderr } = options
  const probes: Probes = { started: [], applied: [] }
  let barrierCalls = 0
  const result = (exitCode: S0Result['exitCode']): S0Result => ({
    exitCode,
    barrierCalls,
    startedRows: probes.started,
    appliedRows: probes.applied,
  })

  let tree: ResolvedTree
  try {
    tree = loadTree(options.distribution, options.operator, s0Profile.allowlist)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    stderr(`s0: ${error.code}: ${error.message}`)
    return result(2)
  }

  const manifests = options.manifests ?? s0Profile.stubManifests
  const visibility = options.visibility ?? s0Profile.visibility
  const trust = trustFor(visibility)
  for (const record of treeRecords(
    tree,
    row => trust.describe(row).names,
    () => 's0-double',
  ))
    write(record)

  const rows: RowSpec[] = pluginRows(tree.rows).map(row => {
    const manifest = manifests.get(row.id) ?? NO_MANIFEST
    return { row, manifest, plugin: stubRowPlugin(row.id, manifest, probes) }
  })
  const expected = expectedPhases(rows)

  const root = new Context()
  let loaded: readonly LoadedRow[] = []
  let shutdownReport: ReturnType<typeof runShutdown> | undefined
  const shutdown = () =>
    (shutdownReport ??= runShutdown(
      registry,
      expected,
      options.shutdownDeadlineMs,
      monotonicClock,
      {
        log: write,
        stopsFirst: stopOrderOf(order),
        disposeRoot: () => disposeTree(root, loaded),
      },
    ))
  const order = rowOrder(rows)
  const registry = new ProbedRegistry(probes.started)

  const omitted = new Set(options.omitEntryObjects ?? [])
  if (!omitted.has(S0_ASSEMBLY_LIFECYCLE_KEY))
    await root.plugin(S0AssemblyLifecycleService, registry)
  omitted.delete(S0_ASSEMBLY_LIFECYCLE_KEY)

  const objectFor = (name: ServiceName): unknown => {
    if (name === ISSUER_NAME) return { issue: (claim: unknown) => claim }
    if (name === WORK_NAME) {
      const bindingsCtx = trust.isTrusted(BINDINGS_NAME)
        ? trust.contextForName(root, BINDINGS_NAME)
        : root
      return createSessionWorkPrincipals({ issue: claim => claim }, bindingsCtx, BINDINGS_NAME)
    }
    return Object.freeze({ standIn: name })
  }
  const entryObjects: EntryObject[] = [
    ...new Set([ISSUER_NAME, WORK_NAME, ...entryNames(s0Profile.stubManifests)]),
  ].map(name => ({ name, value: objectFor(name) }))

  const started = await startTree({
    root,
    trust,
    rows,
    entryObjects,
    omitEntryObjects: [...omitted],
    readinessTimeoutMs: options.readinessTimeoutMs,
    barrier: () => {
      barrierCalls += 1
    },
  })

  if (started.kind !== 'started') {
    if (started.kind === 'rejected')
      for (const diagnostic of started.diagnostics) stderr(`s0: ${describeDiagnostic(diagnostic)}`)
    else if (started.kind === 'entry-failed')
      stderr(`s0: entry-object ${started.name}: install failed`)
    else stderr('s0: preparation failed')
    await root.fiber.dispose()
    return result(started.exitCode)
  }

  loaded = started.rows
  const startFailure =
    barrierCalls > 0 ? await registry.startAll(startOrderOf(order, rows)) : undefined
  for (const state of started.report.rows) write({ kind: 'row-state', ...state })
  write({
    kind: 'startup-result',
    profile: 's0',
    scope: 'loader-only',
    accepting: false,
    enabledRows: tree.rows.length,
    outcome: startFailure === undefined ? started.report.outcome : 'start-failed',
    ...(startFailure === undefined ? {} : { startFailure }),
    barrierCalls,
    startedRows: probes.started,
    appliedRows: probes.applied,
  })

  const report = await shutdown()
  write({ kind: 'shutdown-result', ...report })
  return result(
    finalExitCode(startFailure === undefined ? started.report.exitCode : 3, report.overall),
  )
}

export type RunServeOptions = Readonly<{
  distribution: unknown
  operator?: unknown
  readinessTimeoutMs: number
  shutdownDeadlineMs: number
  drainDeadlineMs?: number
  rootDisposalDeadlineMs?: number
  dependencyDeadlineMs?: number
  publisherKeys?: readonly string[]
  stateRoot: string
  stop: AbortSignal
  controlStop?: (reason: string) => void
  write: (record: S0Record) => void
  stderr: (line: string) => void
  plugins?: Readonly<Record<string, unknown>>
  entryObjects?: readonly EntryObjectModule[]
  manifests?: ReadonlyMap<RowId, RowManifest>
  visibility?: Visibility
  hostScreen?: ScreenChoice
  hostBrowser?: BrowserSource
  /** The one time of this run; absent: the system time. The release entry gives none. */
  time?: EntryTime
  instance?: Instance
  extraPlugins?: Readonly<Record<string, unknown>>
  /** Which part of the assembly this process runs; absent: the distribution's profile decides. */
  role?: Role
  slot?: number
  /** The port clients reach this process on; absent in a child, which answers on its own socket. */
  port?: number
}>

export type ServeResult = Readonly<{
  exitCode: 0 | 2 | 3 | 4 | 5
  accepting: boolean
  barrierCalls: number
  startedRows: readonly string[]
  appliedRows: readonly string[]
  implementations: Readonly<Record<Implementation, number>>
}>

const SERVE_PREFIX = 'serve'

const NO_ROWS_YET: Record<Implementation, number> = {
  real: 0,
  'contract-double': 0,
  's0-double': 0,
}
const ROOT_DISPOSAL_DEADLINE_MS = 10_000
const DEPENDENCY_DEADLINE_MS = 30_000
const HOST_ROW = 'execution-host' as RowId
const watchOf = (options: RunServeOptions) => ({
  stop: options.stop,
  stderr: options.stderr,
  dependencyDeadlineMs: options.dependencyDeadlineMs ?? DEPENDENCY_DEADLINE_MS,
  startDeadlineMs: options.readinessTimeoutMs,
})
const rootDeadlineOf = (options: RunServeOptions): number =>
  options.rootDisposalDeadlineMs ?? ROOT_DISPOSAL_DEADLINE_MS

export async function runServe(options: RunServeOptions): Promise<ServeResult> {
  const wrongInstance = refusedInstance(options.stateRoot, options.instance ?? 'release')
  if (wrongInstance !== undefined) {
    options.stderr(`${SERVE_PREFIX}: ${wrongInstance}`)
    return {
      exitCode: 3,
      accepting: false,
      barrierCalls: 0,
      startedRows: [],
      appliedRows: [],
      implementations: { real: 0, 'contract-double': 0, 's0-double': 0 },
    }
  }
  const hostFiles = createHostFilesRuntime({
    diagnose: diagnostic => options.stderr(`${SERVE_PREFIX}: ${diagnostic.kind}`),
  })
  let lock: StateLock | undefined
  const lockState = async (rows: readonly TreeRow[]): Promise<string | null> => {
    if (options.role !== undefined) return null
    const note = (line: string): void => options.stderr(`${SERVE_PREFIX}: ${line}`)
    const opened = await openState(options.stateRoot, rows, note)
    if (opened.kind === 'refused') return opened.reason
    lock = opened.lock
    return null
  }
  const units = options.role === 'worker' ? new UnitEvidence() : undefined
  const write: RunServeOptions['write'] = record => {
    if (
      options.role === undefined &&
      record.kind === 'startup-result' &&
      record['accepting'] === true
    )
      stampState(options.stateRoot)
    options.write(record)
  }
  try {
    const resolved = await resolveServePlugins(options, units ?? lockEvidence(() => lock))
    if ('code' in resolved && 'message' in resolved && typeof resolved.code === 'string') {
      options.stderr(`${SERVE_PREFIX}: ${resolved.code}: ${resolved.message}`)
      return {
        exitCode: 2,
        accepting: false,
        barrierCalls: 0,
        startedRows: [],
        appliedRows: [],
        implementations: { real: 0, 'contract-double': 0, 's0-double': 0 },
      }
    }
    const defaultEntries =
      options.entryObjects !== undefined
        ? options.entryObjects
        : options.role === 'storage'
          ? await loadStorageEntryObjects()
          : await loadReleaseEntryObjects()
    const extraAllowlist =
      options.plugins === undefined
        ? [...RELEASE_ALLOWLIST, ...Object.keys(options.extraPlugins ?? {})]
        : []
    return await runServeWithHostFiles(
      { ...options, plugins: resolved, entryObjects: defaultEntries, write },
      hostFiles,
      lockState,
      units,
      extraAllowlist,
    )
  } finally {
    await hostFiles.close()
    lock?.release()
  }
}

function entryObjectRecords(
  modules: readonly EntryObjectModule[],
  placeholders: readonly ServiceName[],
  trust: Trust,
): S0Record[] {
  return [
    {
      kind: 'entry-object',
      name: S0_ASSEMBLY_LIFECYCLE_KEY,
      implementation: 'real',
      trusted: false,
    },
    ...modules.map((module): S0Record => ({
      kind: 'entry-object',
      name: module.name,
      implementation: module.implementation,
      trusted: trust.isTrusted(module.name),
    })),
    ...placeholders.map((name): S0Record => ({
      kind: 'entry-object',
      name,
      implementation: 's0-double',
      trusted: trust.isTrusted(name),
    })),
  ]
}

function entryObjectsOf(
  modules: readonly EntryObjectModule[],
  placeholders: readonly ServiceName[],
  env: EntryEnv,
): EntryObject[] {
  return [
    ...modules.map((module): EntryObject => ({
      name: module.name,
      implementation: module.implementation,
      registersFor: module.registersFor ?? [],
      install: scope => module.install(scope, env),
    })),
    ...placeholders.map((name): EntryObject => ({
      name,
      implementation: 's0-double',
      value: Object.freeze({ standIn: name }),
    })),
  ]
}

const implementationOfSpec = (spec: RowSpec): Implementation => spec.implementation ?? 's0-double'

function implementationCounts(rows: readonly RowSpec[]): Readonly<{
  counts: Record<Implementation, number>
  of: ReadonlyMap<RowId, Implementation>
}> {
  const counts: Record<Implementation, number> = { real: 0, 'contract-double': 0, 's0-double': 0 }
  for (const spec of rows) counts[implementationOfSpec(spec)] += 1
  return { counts, of: new Map(rows.map(spec => [spec.row.id, implementationOfSpec(spec)])) }
}

type Started = Extract<StartResult, { kind: 'started' }>
type StartFailure = Exclude<StartResult, { kind: 'started' }>

type Starts = Awaited<ReturnType<typeof startsWithin>> | undefined

function startVerdict(starts: Starts, started: Started) {
  const { exitCode, outcome } = started.report
  if (starts === undefined) return { code: exitCode, outcome, startFailure: undefined }
  if (typeof starts === 'string')
    return { code: 4 as const, outcome: starts, startFailure: undefined }
  return { code: 3 as const, outcome: 'start-failed' as const, startFailure: starts }
}

async function refusedBeforeAccepting(
  input: Readonly<{ beforeAccepting?: () => Promise<void>; options: RunServeOptions }>,
): Promise<boolean> {
  try {
    await input.beforeAccepting?.()
    return false
  } catch (error) {
    input.options.stderr(`serve: ${error instanceof Error ? error.message : String(error)}`)
    return true
  }
}

async function startAndReport(
  input: Readonly<{
    registry: RowSupervision
    order: Parameters<RowSupervision['startAll']>[0]
    started: Started
    barrierCalls: number
    enabledRows: number
    implementations: Record<Implementation, number>
    external: () => readonly Readonly<Record<string, unknown>>[]
    probes: Probes
    write: RunServeOptions['write']
    options: RunServeOptions
    /** Answers the role's own clients before this process says it accepts; a refusal fails the start. */
    beforeAccepting?: () => Promise<void>
  }>,
): Promise<0 | 3 | 4> {
  const { started, barrierCalls, probes, write } = input
  const starts =
    barrierCalls > 0
      ? await startsWithin(input, input.options.readinessTimeoutMs, input.options.stop)
      : undefined
  const verdict = startVerdict(starts, started)
  const refused = verdict.code === 0 && (await refusedBeforeAccepting(input))
  const startCode = refused ? 3 : verdict.code
  for (const state of started.report.rows) write({ kind: 'row-state', ...state })
  const durability = await probeDurableFiles(input.options.stateRoot).catch((error: unknown) => ({
    unreadable: String((error as { code?: unknown }).code ?? error),
  }))
  write({
    kind: 'startup-result',
    profile: 'real',
    scope: 'serving',
    accepting: startCode === 0,
    durability: { ...durability, levels: durabilityLevels() },
    enabledRows: input.enabledRows,
    outcome: verdict.outcome,
    stuck: started.report.stuck,
    ...(verdict.startFailure === undefined ? {} : { startFailure: verdict.startFailure }),
    implementations: input.implementations,
    external: input.external(),
    barrierCalls,
    startedRows: probes.started,
    appliedRows: probes.applied,
  })
  return startCode
}

async function startsWithin(
  {
    registry,
    order,
  }: Readonly<{
    registry: RowSupervision
    order: Parameters<RowSupervision['startAll']>[0]
  }>,
  deadlineMs: number,
  stop: AbortSignal,
): Promise<Awaited<ReturnType<RowSupervision['startAll']>> | 'start-timeout' | 'stopped'> {
  const timer = monotonicClock.after(deadlineMs)
  const stopping = stopOf(stop)
  try {
    return await Promise.race([
      registry.startAll(order),
      timer.promise.then(() => 'start-timeout' as const),
      stopping.asked.then(() => 'stopped' as const),
    ])
  } finally {
    timer.cancel()
    stopping.cancel()
  }
}

function rootRetirement(
  deadlineMs: number,
  loaded: () => readonly LoadedRow[],
  stderr: RunServeOptions['stderr'],
): Pick<
  NonNullable<Parameters<typeof runShutdown>[4]>,
  'disposeRootMs' | 'undisposedRows' | 'rootStuck'
> {
  return {
    disposeRootMs: deadlineMs,
    undisposedRows: () =>
      loaded()
        .filter(inTransit)
        .map(row => row.id),
    rootStuck: stuck =>
      stderr(
        `${SERVE_PREFIX}: root disposal did not settle within ${deadlineMs} ms; the process ends without it; stuck rows: ${stuck.join(', ') || 'none named'}`,
      ),
  }
}

/** The root of one run; it carries what the process before it left when it went down. */
function rootOf(options: RunServeOptions): Context {
  const { stateRoot, role, slot } = options
  const publisherKeys = options.publisherKeys ?? []
  const root = new Context()
  root.provide(LAST_FALL_KEY, takeLastFall(stateRoot, { role, slot }))
  root.provide(PUBLISHER_KEYS_KEY, publisherKeys)
  return root
}

async function settleStartFailure(
  started: StartFailure,
  io: Readonly<{
    write: RunServeOptions['write']
    stderr: RunServeOptions['stderr']
    root: Context
    shutdown: () => ReturnType<typeof runShutdown>
    options: RunServeOptions
  }>,
): Promise<ServeResult['exitCode']> {
  const past = (deadline: boolean): string => (deadline ? ': the start deadline passed' : '')
  const retire = async (): Promise<void> => {
    const dispose = () => io.root.fiber.dispose()
    if ((await disposeWithin(dispose, rootDeadlineOf(io.options), monotonicClock)) === 'late')
      io.stderr(`${SERVE_PREFIX}: root disposal did not settle; the process ends without it`)
  }
  switch (started.kind) {
    case 'rejected':
      for (const diagnostic of started.diagnostics)
        io.stderr(`${SERVE_PREFIX}: ${describeDiagnostic(diagnostic)}`)
      await retire()
      return started.exitCode
    case 'entry-failed': {
      io.stderr(
        `${SERVE_PREFIX}: entry-object ${started.name}: install failed${past(started.deadline)}`,
      )
      const report = await io.shutdown()
      io.write({ kind: 'shutdown-result', ...report })
      return started.exitCode
    }
    case 'preparation-failed':
      io.stderr(`${SERVE_PREFIX}: tenant directory preparation failed${past(started.deadline)}`)
      await retire()
      return started.exitCode
  }
}

function hostSourcesOf(options: RunServeOptions): HostSources {
  const system = systemSources(options.role === 'worker' ? process.ppid : process.pid)
  return {
    screen: options.hostScreen?.screen ?? system.screen,
    browser: options.hostBrowser ?? system.browser,
  }
}

async function runServeWithHostFiles(
  options: RunServeOptions,
  hostFiles: HostFilesRuntime,
  lockState: (rows: readonly TreeRow[]) => Promise<string | null>,
  units?: UnitEvidence,
  extraAllowlist: readonly string[] = [],
): Promise<ServeResult> {
  const { stderr } = options
  const write = sealedAfterShutdownResult(options.write, stderr)
  const executionHost = createExecutionHostBinding(hostFiles, hostSourcesOf(options))
  const telemetry = createTelemetryBinding({
    write,
    stderr,
    summary: line => stderr(`${SERVE_PREFIX}: ${line}`),
  })
  const profile = serveProfile(
    { ...options.plugins, executionHost: executionHost.plugin, telemetry: telemetry.plugin },
    extraAllowlist,
  )
  const probes: Probes = { started: [], applied: [] }
  let barrierCalls = 0
  let accepting = false
  let implementations = NO_ROWS_YET
  const result = (exitCode: ServeResult['exitCode']): ServeResult => ({
    exitCode,
    accepting,
    barrierCalls,
    startedRows: probes.started,
    appliedRows: probes.applied,
    implementations,
  })

  const assembled = assembledTree(
    options,
    profile,
    options.manifests ?? profile.stubManifests,
    probes,
    { executionHost, telemetry },
  )
  if ('code' in assembled) {
    stderr(`${SERVE_PREFIX}: ${assembled.code}: ${assembled.message}`)
    return result(2)
  }
  const { tree, rows, disclosure } = assembled
  const manifests = options.manifests ?? profile.stubManifests
  const refused = await lockState(tree.rows)
  if (refused !== null) {
    stderr(`${SERVE_PREFIX}: ${refused}`)
    return result(2)
  }
  const kinds = implementationCounts(rows)
  implementations = kinds.counts

  const trust = trustFor(options.visibility ?? profile.visibility)
  announceTree(tree, trust, kinds, telemetry, write)
  const offered = offeredBy([...profile.declarations.values()].map(each => each.declaration))
  const refusedRow = (line: string) => stderr(`${SERVE_PREFIX}: ${line}`)
  // An external row runs in the roles it names, the worker when it names none; a single process runs them all.
  const runsHere = (row: TreeRow) =>
    !isDirectoryRow(row) ||
    options.role === undefined ||
    (row.roles ?? ['worker']).includes(options.role)
  const external = await externalStart(tree.rows.filter(runsHere), rows, offered, {
    write,
    refused: refusedRow,
  })

  const entries = announceEntries(options, profile, manifests, rows, trust, write)

  const expected = expectedPhases(rows)
  const root = rootOf(options)
  root.logger.exporter(telemetry.bridge.exporter)
  installToolResultDisclosure(root, disclosure)
  let loaded: readonly LoadedRow[] = []
  let mounted: readonly LoadedRow[] = []
  let shutdownReport: ReturnType<typeof runShutdown> | undefined
  const shutdown = () => {
    hostFiles.stopPeriodic()
    return (shutdownReport ??= runShutdown(
      registry,
      expected,
      options.shutdownDeadlineMs,
      monotonicClock,
      {
        log: write,
        stopsFirst: stopOrderOf(orderNow()),
        ...(options.drainDeadlineMs === undefined ? {} : { drainMs: options.drainDeadlineMs }),
        ...(finishHostFiles === undefined
          ? {}
          : { withRow: { row: HOST_ROW, run: finishHostFiles } }),
        afterStorage: deadline => telemetry.close(Math.max(0, deadline - monotonicClock.now())),
        disposeRoot: async () => {
          await finishHostFiles?.()
          await hostFiles.close()
          await disposeTree(root, [...loaded, ...mounted])
        },
        ...rootRetirement(rootDeadlineOf(options), () => [...loaded, ...mounted], stderr),
      },
    ))
  }
  const finishHostFiles = rows.some(spec => spec.row.plugin === 'executionHost')
    ? () =>
        hostFiles.finish(async () => {
          const row = loaded.find(candidate => candidate.id === HOST_ROW)
          if (row !== undefined) await disposeRow(row, () => hostFiles.request())
        })
    : undefined
  const orderNow = () => rowOrder(rows, loaded.length === 0 ? undefined : { root, loaded })
  const registry = new ProbedRegistry(probes.started)
  await root.plugin(S0AssemblyLifecycleService, registry)

  const env = entryEnvOf(root, trust, options)
  if (units !== undefined) holdUnitEvidence(root, units)
  const started = await startTree({
    root,
    trust,
    rows,
    external: external.specs,
    entryObjects: entryObjectsOf(entries.modules, entries.placeholders, env),
    prepare: () => {
      if (options.role === undefined) prepareStartupDirectory(rows)
    },
    readinessTimeoutMs: options.readinessTimeoutMs,
    barrier: () => {
      barrierCalls += 1
    },
    stop: options.stop,
  })

  if (started.kind !== 'started')
    return result(await settleStartFailure(started, { write, stderr, root, shutdown, options }))

  loaded = started.rows
  mounted = started.external
  const externals =
    options.role === 'storage'
      ? undefined
      : createExternals({
          root,
          rows,
          offered,
          loaded: () => [...loaded, ...mounted],
          mounted: () => mounted,
          keep: row => {
            mounted = [...mounted, row]
          },
          drop: id => {
            mounted = mounted.filter(row => row.id !== id)
          },
          standWithinMs: options.readinessTimeoutMs,
          write,
          judged: external.admissions.map(each =>
            each.kind === 'refused'
              ? { id: each.id, kind: each.kind, reason: each.reason, detail: each.detail }
              : { id: each.id, kind: each.kind },
          ),
        })
  const serving = servingOf({
    registry,
    root,
    rows,
    loaded,
    order: orderNow(),
    tree,
    external,
    externals,
    options,
  })
  const served = await serveAndClose(
    serving,
    { write, options, probes, shutdown },
    {
      started,
      barrierCalls,
      implementations,
    },
  )
  accepting = served.accepting
  return result(served.exitCode)
}

/** Writes the record of every row this run assembled. */
function announceTree(
  tree: ResolvedTree,
  trust: ReturnType<typeof trustFor>,
  kinds: ReturnType<typeof implementationCounts>,
  telemetry: ReturnType<typeof createTelemetryBinding>,
  write: (record: S0Record) => void,
): void {
  for (const record of treeRecords(
    tree,
    row => trust.describe(row).names,
    row => kinds.of.get(row) ?? 's0-double',
    telemetry.describe,
  ))
    write(record)
}

/** Writes the entry objects and the placeholders the rows know them by. */
function announceEntries(
  options: RunServeOptions,
  profile: ReturnType<typeof serveProfile>,
  manifests: ReturnType<typeof serveProfile>['stubManifests'],
  rows: readonly RowSpec[],
  trust: ReturnType<typeof trustFor>,
  write: (record: S0Record) => void,
): Readonly<{
  modules: Parameters<typeof entryObjectsOf>[0]
  placeholders: readonly ServiceName[]
}> {
  const modules = options.entryObjects ?? []
  const placeholders = placeholderNames(
    rows,
    profile,
    manifests,
    new Set(modules.map(module => module.name)),
  )
  for (const record of entryObjectRecords(modules, placeholders, trust)) write(record)
  return { modules, placeholders }
}

function servingOf(
  given: Readonly<{
    registry: RowSupervision
    root: Context
    rows: readonly RowSpec[]
    loaded: readonly LoadedRow[]
    order: ReturnType<typeof rowOrder>
    tree: ResolvedTree
    external: ExternalStart
    externals: ReturnType<typeof createExternals> | undefined
    options: RunServeOptions
  }>,
) {
  return {
    externals: given.externals,
    registry: given.registry,
    root: given.root,
    rows: given.rows,
    loaded: given.loaded,
    order: given.order,
    named: given.tree.named ?? [],
    external: given.external,
    directoryFile:
      given.options.role === 'storage' ? treeDirectoryFile(pluginRows(given.tree.rows)) : undefined,
  }
}

/** The storage service's process keeps the tenant directory of its assembly: it is the file's one writer. */
function directoryAsks(file: string | undefined): StorageAsks {
  if (file === undefined) return {}
  return { [TENANT_DIRECTORY_TOPIC]: answerDirectoryAsks(keepTenantDirectory(file)) }
}

async function serveAndClose(
  tree: Readonly<{
    registry: RowSupervision
    root: Context
    rows: readonly RowSpec[]
    loaded: readonly LoadedRow[]
    order: ReturnType<typeof rowOrder>
    named: readonly string[]
    external: ExternalStart
    externals: ReturnType<typeof createExternals> | undefined
    directoryFile: string | undefined
  }>,
  io: Readonly<{
    write: RunServeOptions['write']
    options: RunServeOptions
    probes: Probes
    shutdown: () => ReturnType<typeof runShutdown>
  }>,
  start: Readonly<{
    started: Started
    barrierCalls: number
    implementations: Record<Implementation, number>
  }>,
): Promise<Pick<ServeResult, 'accepting' | 'exitCode'>> {
  const { registry, root, rows, loaded, order } = tree
  const { write, options, probes } = io
  const storageSocket =
    options.role === 'storage'
      ? rolePaths({ stateRoot: options.stateRoot, role: 'storage' }).socket
      : undefined
  let serving: Awaited<ReturnType<typeof serveStorage>> | undefined
  const startCode = await startAndReport({
    registry,
    order: startOrderOf(order, rows),
    ...start,
    enabledRows: rows.length,
    external: () => externalSection(tree.external.admissions, start.started),
    probes,
    write,
    options,
    ...(storageSocket === undefined
      ? {}
      : {
          beforeAccepting: async () => {
            const row = loaded.find(candidate => candidate.id === 'storage')
            const storage = row?.ctx.get('storage', false) as SqlStorage | undefined
            if (storage === undefined) throw new Error('storage service is not attached')
            const host = row?.ctx.get(storageHostKey, false) as StorageHostAdapter | undefined
            if (host === undefined) throw new Error('storage service has no storage host')
            serving = await serveStorage({
              socket: storageSocket,
              storage,
              sync: scope => host.sync(scope),
              asks: directoryAsks(tree.directoryFile),
              unlink: path => rmSync(path, { force: true }),
              leases: unitLeases(options),
            })
          },
        }),
  })
  const accepting = startCode === 0
  if (accepting) queueMicrotask(flushCompileCache)
  const control = {
    stateRoot: options.stateRoot,
    ...(options.controlStop === undefined ? {} : { stop: options.controlStop }),
    viaParent: options.role !== undefined,
    rows,
    trust: { publisherKeys: options.publisherKeys ?? [], named: tree.named },
    external: tree.external.ids,
    applied: probes.applied,
    stopWithin: { ms: options.shutdownDeadlineMs, now: monotonicClock.now },
    wrap: (id: RowId, plugin: Plugin.Object) => declaredRowPlugin(id, plugin, probes),
    ...(tree.externals === undefined ? {} : { externals: tree.externals }),
  }
  const swaps = new Map(rows.map(spec => [spec.row.id as string, spec.swap]))
  const swapOf = (row: string): SwapWay => {
    const swap = swaps.get(row)
    return swap === undefined ? 'restart' : wayOf(swap)
  }
  const watch = { registry, root, loaded, undeclared: order.undeclared, swapOf, write, control }
  const left = accepting ? await serveUntilStop({ ...watch, ...watchOf(options) }) : undefined
  await serving?.close()
  const report = await io.shutdown()
  write({ kind: 'shutdown-result', ...report })
  const exitCode =
    left === undefined || left.code === 0 ? finalExitCode(startCode, report.overall) : left.code
  return { accepting, exitCode }
}
