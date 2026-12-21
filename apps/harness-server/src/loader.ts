import type { Context, Plugin } from '@deepseek-ai/cordis'
import { ConfigError, distributionSchema, operatorSchema, parseBoundary } from './config-schema.ts'
import { awaitReadiness, stopOf, type LoadedRow, type ReadinessReport } from './readiness.ts'
import { edgesOf, startsAfter, type Swap } from '@omne-harness/assembly'
import type { RowEntry } from './row.ts'
import type { Trust } from './trust.ts'
import type { Implementation, RowId, RowManifest, ServiceName, PluginRow } from './types.ts'

export function validateFactoryRows(options: {
  distribution: unknown
  operator: unknown
  allowlist: readonly string[]
  bindings: Readonly<Record<string, string>>
}): void {
  const distribution = parseBoundary(distributionSchema(options.allowlist), options.distribution)
  for (const row of distribution.rows) {
    const required = options.bindings[row.plugin]
    if (required !== undefined && required !== row.id)
      throw new ConfigError('invalid-config', `factory export requires row ${required}`)
  }
  if (options.operator === undefined) return
  const operator = parseBoundary(operatorSchema(options.allowlist), options.operator)
  for (const op of operator.ops) {
    if (op.kind === 'insert' && 'plugin' in op.row && options.bindings[op.row.plugin] !== undefined)
      throw new ConfigError('invalid-config', 'factory row cannot be inserted')
  }
}

export type RowSpec = Readonly<{
  row: PluginRow
  manifest: RowManifest
  plugin: Plugin
  implementation?: Implementation
  declared?: Readonly<{ row: RowId; via: ServiceName | null }>
  swap?: Swap
  contracts?: Readonly<Record<ServiceName, string>>
  forExternalRows?: readonly ServiceName[]
  /** The row plugin the release ships for this row, as a new generation of it would apply it. */
  shipped?: Plugin.Object
  entries?: readonly RowEntry[]
  fixed?: readonly Plugin.Object[]
}>

export type ExternalRowSpec = Readonly<{
  id: RowId
  config: unknown
  manifest: RowManifest
  plugin: Plugin.Object
}>

export type EntryObject = Readonly<{
  name: ServiceName
  implementation?: Implementation
  registersFor?: readonly RowId[]
}> &
  (Readonly<{ value: unknown }> | Readonly<{ install: (scope: Context) => void | Promise<void> }>)

export type PreflightDiagnostic =
  | Readonly<{ kind: 'duplicate-row'; row: RowId }>
  | Readonly<{ kind: 'invisible-inject'; row: RowId; name: ServiceName }>
  | Readonly<{ kind: 'split-provider-group'; group: string; rows: readonly RowId[] }>
  | Readonly<{ kind: 'row-binding'; row: RowId; plugin: string; declared: RowId }>
  | Readonly<{
      kind: 'double-dependency'
      row: RowId
      name: ServiceName
      provider: RowId | 'entry-object'
    }>
  | Readonly<{ kind: 'via-unregistered'; row: RowId; via: ServiceName }>
  | Readonly<{ kind: 'duplicate-entry-object'; name: ServiceName }>
  | Readonly<{ kind: 'external-offer'; row: RowId; name: ServiceName }>

export function describeDiagnostic(d: PreflightDiagnostic): string {
  switch (d.kind) {
    case 'duplicate-row':
      return `duplicate row id "${d.row}"`
    case 'invisible-inject':
      return `row "${d.row}" injects trusted name "${d.name}", which it cannot see`
    case 'split-provider-group':
      return `provider group "${d.group}" is split over rows ${d.rows.join(', ')}`
    case 'external-offer':
      return `row "${d.row}" offers "${d.name}" to external rows, which it does not provide under a contract name`
    case 'row-binding':
      return `export "${d.plugin}" declares row "${d.declared}" but is bound to row "${d.row}"`
    case 'double-dependency':
      return `row "${d.row}" injects "${d.name}", which only the s0-double ${
        d.provider === 'entry-object' ? 'entry object' : `row "${d.provider}"`
      } provides`
    case 'via-unregistered':
      return `row "${d.row}" relies on entry object "${d.via}" to register its shutdown handle, but no such module declares registersFor "${d.row}"`
    case 'duplicate-entry-object':
      return `entry object "${d.name}" is listed more than once`
  }
}

export type PreflightRow = Readonly<{
  id: RowId
  plugin?: string
  manifest: RowManifest
  implementation?: Implementation
  declared?: RowSpec['declared']
  contracts?: RowSpec['contracts']
  forExternalRows?: RowSpec['forExternalRows']
}>

export type PreflightEntryObject = Readonly<{
  name: ServiceName
  implementation?: Implementation
  registersFor?: readonly RowId[]
}>

const implementationOf = (item: { implementation?: Implementation }): Implementation =>
  item.implementation ?? 's0-double'

export function preflight(
  rows: readonly PreflightRow[],
  trust: Trust,
  entryObjects: readonly PreflightEntryObject[] = [],
): PreflightDiagnostic[] {
  const found: PreflightDiagnostic[] = []
  const seen = new Set<RowId>()
  const groups = new Map<string, RowId[]>()
  const providers = new Map<
    ServiceName,
    { implementation: Implementation; provider: RowId | 'entry-object' }
  >()
  const registrars = new Map<ServiceName, PreflightEntryObject>()

  for (const object of entryObjects) {
    if (registrars.has(object.name))
      found.push({ kind: 'duplicate-entry-object', name: object.name })
    registrars.set(object.name, object)
    providers.set(object.name, {
      implementation: implementationOf(object),
      provider: 'entry-object',
    })
  }
  for (const row of rows) {
    for (const name of row.manifest.provides) {
      providers.set(name, { implementation: implementationOf(row), provider: row.id })
    }
  }

  for (const row of rows) {
    const { id, manifest } = row
    if (seen.has(id)) found.push({ kind: 'duplicate-row', row: id })
    seen.add(id)
    const visible = trust.visibleNames(id)
    for (const name of manifest.injects) {
      if (trust.isTrusted(name) && !visible.includes(name))
        found.push({ kind: 'invisible-inject', row: id, name })
    }
    if (manifest.sameProviderGroup !== null) {
      const members = groups.get(manifest.sameProviderGroup) ?? []
      members.push(id)
      groups.set(manifest.sameProviderGroup, members)
    }
    if (implementationOf(row) !== 's0-double') {
      for (const name of manifest.injects) {
        const provider = providers.get(name)
        if (provider?.implementation === 's0-double')
          found.push({ kind: 'double-dependency', row: id, name, provider: provider.provider })
      }
    }
    if (row.declared !== undefined) {
      if (row.declared.row !== id)
        found.push({
          kind: 'row-binding',
          row: id,
          plugin: row.plugin ?? '?',
          declared: row.declared.row,
        })
      const { via } = row.declared
      if (via !== null && !(registrars.get(via)?.registersFor ?? []).includes(id))
        found.push({ kind: 'via-unregistered', row: id, via })
    }
  }
  for (const [group, members] of groups) {
    if (members.length > 1) found.push({ kind: 'split-provider-group', group, rows: members })
  }
  return [...found, ...externalOffers(rows)]
}

function externalOffers(rows: readonly PreflightRow[]): PreflightDiagnostic[] {
  return rows.flatMap(({ id, manifest, contracts, forExternalRows }) =>
    (forExternalRows ?? [])
      .filter(name => !manifest.provides.includes(name) || contracts?.[name] === undefined)
      .map(name => ({ kind: 'external-offer', row: id, name }) as const),
  )
}

export type StartResult =
  | Readonly<{ kind: 'rejected'; exitCode: 2; diagnostics: readonly PreflightDiagnostic[] }>
  | Readonly<{ kind: 'preparation-failed'; exitCode: 3; error: unknown; deadline: boolean }>
  | Readonly<{
      kind: 'entry-failed'
      exitCode: 3
      name: ServiceName
      error: unknown
      deadline: boolean
    }>
  | Readonly<{
      kind: 'started'
      rows: readonly LoadedRow[]
      report: ReadinessReport
      external: readonly LoadedRow[]
    }>

type StartOptions = {
  root: Context
  trust: Trust
  rows: readonly RowSpec[]
  external?: readonly ExternalRowSpec[]
  entryObjects: readonly EntryObject[]
  omitEntryObjects?: readonly ServiceName[] | undefined
  prepare?: () => void | Promise<void>
  /** The deadline of the start, taken twice: by the steps before the rows, then by the loading and the wait. */
  readinessTimeoutMs: number
  barrier: () => void | Promise<void>
  stop?: AbortSignal | undefined
}

const DEADLINE: unique symbol = Symbol('deadline')
const STOP: unique symbol = Symbol('stop')

/** The budget of one start: what is left of its deadline, and a wait that ends at the deadline or at a stop. */
function startBudget(options: StartOptions) {
  const now = (): number =>
    /* wall-clock: operation-timing -- One deadline shared by every step of the start. */ Date.now()
  const startedAt = now()
  const leftMs = (): number => Math.max(0, options.readinessTimeoutMs - (now() - startedAt))
  const stopping = stopOf(options.stop)
  return {
    leftMs,
    stopped: (): boolean => options.stop?.aborted === true,
    async within<T>(work: PromiseLike<T>): Promise<T | typeof DEADLINE | typeof STOP> {
      let timer: ReturnType<typeof setTimeout> | undefined
      const deadline = new Promise<typeof DEADLINE>(resolve => {
        timer = setTimeout(() => resolve(DEADLINE), leftMs())
      })
      try {
        const stop = stopping.asked.then((): typeof STOP => STOP)
        return await Promise.race([Promise.resolve(work), deadline, stop])
      } finally {
        clearTimeout(timer)
      }
    },
    end: () => stopping.cancel(),
  }
}
type Budget = ReturnType<typeof startBudget>

const passed = (step: string): Error => new Error(`the start deadline passed while ${step}`)

function preflightStart(options: StartOptions): PreflightDiagnostic[] {
  return preflight(
    options.rows.map(({ row, manifest, implementation, declared, contracts, forExternalRows }) => ({
      id: row.id,
      plugin: row.plugin,
      manifest,
      ...(implementation === undefined ? {} : { implementation }),
      ...(declared === undefined ? {} : { declared }),
      ...(contracts === undefined ? {} : { contracts }),
      ...(forExternalRows === undefined ? {} : { forExternalRows }),
    })),
    options.trust,
    options.entryObjects,
  )
}

async function installEntryObjects(
  options: StartOptions,
  budget: Budget,
): Promise<Extract<StartResult, { kind: 'entry-failed' }> | typeof STOP | undefined> {
  const { root, trust } = options
  const omitted = new Set(options.omitEntryObjects ?? [])
  for (const name of omitted) {
    if (!options.entryObjects.some(object => object.name === name)) {
      throw new Error(`omitEntryObjects names "${name}", which is not an entry object`)
    }
  }
  for (const object of options.entryObjects) {
    if (omitted.has(object.name)) continue
    const scoped = trust.isTrusted(object.name) ? trust.contextForName(root, object.name) : root
    if ('value' in object) {
      scoped.provide(object.name, object.value)
      continue
    }
    const { name } = object
    try {
      const done = await budget.within(Promise.resolve().then(() => object.install(scoped)))
      if (done === STOP) return STOP
      if (done === DEADLINE)
        return {
          kind: 'entry-failed',
          exitCode: 3,
          name,
          error: passed(`entry object ${name} was installed`),
          deadline: true,
        }
    } catch (error) {
      return { kind: 'entry-failed', exitCode: 3, name, error, deadline: false }
    }
  }
  return undefined
}

function waitingFor(rows: StartOptions['rows']): readonly (readonly number[])[] | undefined {
  const names = rows.map(({ row }) => row.id)
  const edges = edgesOf(
    rows.map(({ row, manifest }) => ({
      name: row.id,
      provides: manifest.provides,
      injects: manifest.injects,
    })),
  )
  const after: ReadonlyMap<string, readonly string[]> = startsAfter(edges)
  const entries = new Set<string>(
    rows.filter(({ manifest }) => manifest.phase === 'entry').map(({ row }) => row.id),
  )
  const others = names.filter(name => !entries.has(name))
  const index = new Map<string, number>(names.map((name, at) => [String(name), at]))
  const needs = names.map(name => {
    const set = new Set<string>()
    for (const other of after.get(name) ?? []) set.add(other)
    if (entries.has(name)) for (const other of others) set.add(other)
    return [...set].flatMap(other => {
      const at = index.get(String(other))
      return at === undefined || other === name ? [] : [at]
    })
  })
  const seen = Array.from({ length: rows.length }, () => 0)
  const visiting = Array.from({ length: rows.length }, () => false)
  const visit = (at: number): boolean => {
    if (visiting[at] === true) return false
    if (seen[at] === 2) return true
    visiting[at] = true
    for (const dep of needs[at] ?? []) if (!visit(dep)) return false
    visiting[at] = false
    seen[at] = 2
    return true
  }
  for (let at = 0; at < rows.length; at += 1) if (!visit(at)) return undefined
  return needs
}

async function loadRows(
  options: StartOptions,
  budget: Budget,
): Promise<{ loaded: LoadedRow[]; complete: boolean }> {
  const { root, trust } = options
  const loaded: LoadedRow[] = []
  const make = (
    row: StartOptions['rows'][number],
  ): { entry: LoadedRow; settled: Promise<'loaded' | 'failed'> } => {
    const ctx = trust.contextForRow(root, row.row.id)
    for (const beside of [...(row.entries ?? []).map(entry => entry.plugin), ...(row.fixed ?? [])])
      ctx.plugin(beside)
    const fiber = ctx.plugin(row.plugin, row.row.config)
    const entry: LoadedRow = {
      id: row.row.id,
      ctx,
      fiber,
      manifest: row.manifest,
      visible: trust.visibleNames(row.row.id),
    }
    loaded.push(entry)
    const settled = Promise.resolve(
      fiber.then(
        () => 'loaded' as const,
        (error: unknown) => {
          entry.error = error
          return 'failed' as const
        },
      ),
    )
    return { entry, settled }
  }
  const deps = waitingFor(options.rows)
  if (deps === undefined) {
    let stalled = false
    for (let index = 0; index < options.rows.length; index += 1) {
      if (budget.stopped()) return { loaded, complete: false }
      const row = options.rows[index]
      if (row === undefined) continue
      const made = make(row)
      if (stalled) continue
      const won = await budget.within(made.settled)
      if (won === STOP) return { loaded, complete: false }
      if (won === DEADLINE || won === 'failed') stalled = true
    }
    return { loaded, complete: true }
  }
  if (budget.stopped()) return { loaded, complete: false }
  const promises = new Map<number, Promise<'loaded' | 'failed'>>()
  const dependents: number[][] = Array.from({ length: options.rows.length }, () => [])
  const remaining: number[] = []
  for (let index = 0; index < options.rows.length; index += 1) {
    const needs = deps[index] ?? []
    remaining[index] = needs.length
    for (const dep of needs) dependents[dep]?.push(index)
  }
  let stalled = false
  let made = 0
  let open = 0
  let settled = false
  let resolveDone = (): void => {}
  const done = new Promise<void>(resolve => {
    resolveDone = resolve
  })
  const finish = (): void => {
    if (settled || stalled || made !== options.rows.length || open !== 0) return
    settled = true
    resolveDone()
  }
  const fail = (): void => {
    if (stalled) return
    stalled = true
    startRemaining()
    settled = true
    resolveDone()
  }
  const startRemaining = (): void => {
    for (let index = 0; index < options.rows.length; index += 1) makeAt(index)
  }
  const makeAt = (index: number): void => {
    const row = options.rows[index]
    if (row === undefined || promises.has(index)) return
    made += 1
    open += 1
    const pending = make(row).settled
    promises.set(index, pending)
    void pending.then(outcome => {
      open -= 1
      if (outcome === 'failed') {
        fail()
        return
      }
      if (stalled) return
      for (const dependent of dependents[index] ?? []) {
        remaining[dependent] = (remaining[dependent] ?? 0) - 1
        if (remaining[dependent] === 0) makeAt(dependent)
      }
      finish()
    })
  }
  for (let index = 0; index < options.rows.length; index += 1)
    if (remaining[index] === 0) makeAt(index)
  finish()
  const won = await budget.within(done)
  if (won === STOP) return { loaded, complete: false }
  if (won === DEADLINE && !stalled) {
    stalled = true
    startRemaining()
  }
  return { loaded, complete: true }
}

function loadExternalRows(options: StartOptions): LoadedRow[] {
  return (options.external ?? []).map(({ id, config, manifest, plugin }) => {
    const fiber = options.root.plugin(plugin, config)
    const entry: LoadedRow = { id, ctx: options.root, fiber, manifest, visible: [] }
    fiber.then(undefined, (error: unknown) => {
      entry.error = error
    })
    return entry
  })
}

export async function startTree(options: StartOptions): Promise<StartResult> {
  const diagnostics = preflightStart(options)
  if (diagnostics.length > 0) return { kind: 'rejected', exitCode: 2, diagnostics }

  let budget = startBudget(options)
  try {
    const stoppedEarly = async (): Promise<StartResult> => ({
      kind: 'started',
      rows: [],
      report: await awaitReadiness({
        rows: [],
        timeoutMs: 0,
        barrier: options.barrier,
        stop: options.stop,
        complete: false,
      }),
      external: [],
    })
    if (budget.stopped()) return await stoppedEarly()
    try {
      const prepared = await budget.within(Promise.resolve().then(() => options.prepare?.()))
      if (prepared === STOP) return await stoppedEarly()
      if (prepared === DEADLINE) {
        const error = passed('the tenant directories were prepared')
        return { kind: 'preparation-failed', exitCode: 3, error, deadline: true }
      }
    } catch (error) {
      return { kind: 'preparation-failed', exitCode: 3, error, deadline: false }
    }

    const entryFailed = await installEntryObjects(options, budget)
    if (entryFailed === STOP) return await stoppedEarly()
    if (entryFailed !== undefined) return entryFailed

    // The rows get the whole deadline again: what the steps before them took is not theirs to pay.
    budget.end()
    budget = startBudget(options)
    const { loaded, complete } = await loadRows(options, budget)
    const external = complete ? loadExternalRows(options) : []
    const report = await awaitReadiness({
      rows: loaded,
      timeoutMs: budget.leftMs(),
      barrier: options.barrier,
      stop: options.stop,
      complete,
    })
    return { kind: 'started', rows: loaded, report, external }
  } finally {
    budget.end()
  }
}

/** Explicit unload waits for the fiber before the entry runs its maintenance callback. */
export async function disposeRow(
  row: LoadedRow,
  afterDispose?: () => Promise<unknown>,
): Promise<void> {
  await row.fiber.dispose()
  await afterDispose?.()
}

export async function disposeTree(root: Context, rows: readonly LoadedRow[]): Promise<void> {
  const errors: unknown[] = []
  for (const row of [...rows].reverse()) {
    try {
      await disposeRow(row)
    } catch (error) {
      errors.push(error)
    }
  }
  try {
    await root.fiber.dispose()
  } catch (error) {
    errors.push(error)
  }
  if (errors.length > 0) throw new AggregateError(errors, 'tree disposal failed')
}

export type PrincipalIssuer = Readonly<{
  issue: (claim: { session: string; owner: string }) => unknown
}>

export type SessionPrincipalBindings = Readonly<{
  ownerOf: (session: string) => string | undefined
}>

export type SessionWorkPrincipals = Readonly<{
  forSession: (
    session: string,
  ) => Readonly<{ kind: 'issued'; principal: unknown }> | Readonly<{ kind: 'unavailable' }>
}>

export function createSessionWorkPrincipals(
  issuer: PrincipalIssuer,
  bindingsCtx: Context,
  bindingsName: ServiceName,
): SessionWorkPrincipals {
  return {
    forSession(session) {
      const bindings = bindingsCtx.reflect.get(bindingsName) as SessionPrincipalBindings | undefined
      const owner = bindings?.ownerOf(session)
      if (owner === undefined) return { kind: 'unavailable' }
      return { kind: 'issued', principal: issuer.issue({ session, owner }) }
    },
  }
}
