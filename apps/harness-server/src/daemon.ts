import { pluginRows, type PluginRow } from './types.ts'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { join } from 'node:path'
import { createServer, type Server } from 'node:http'
import { openControl, withStop } from './control-port.ts'
import { flushCompileCache } from './compile-cache.ts'
import {
  withDeadline,
  type Child,
  type ChildEnd,
  type ChildFiles,
  type ChildSetting,
} from './daemon-children.ts'
import { childStopLimitOf } from './stop-limits.ts'
import { STOP_NOW_WORD } from './stop-requests.ts'
import { Children, socketOf, stopAll, stopAsked, supervise } from './daemon-supervision.ts'
import { Front } from './daemon-front.ts'
import { layerWith, type Layer } from './daemon-external.ts'
import { externalRequest, isExternalRequest } from './external-live.ts'
import { Liveness } from './daemon-liveness.ts'
import { askChild, UNIT_TOPIC } from './parent-channel.ts'
import { loadTree } from './plugin-tree.ts'
import { tracedFallOf } from './process-fall.ts'
import type { SlotStatus } from './route-table.ts'
import { RELEASE_ALLOWLIST } from './release-plugins.ts'
import type { RunServeOptions, ServeResult } from './run.ts'
import { refusedInstance } from './state-instance.ts'
import { openState } from './state-open.ts'
import { prepareTreeDirectory } from './startup-directory.ts'
import { stampState } from './state-stamp.ts'
import { SLOT_SPAWN_AT_BUSY, UNIT_LEAVE_MS, WORKER_HEARTBEAT } from './local/operator-defaults.ts'
import { budgetFor, budgetOf, unfitOf, type Budget, type BudgetRule } from './slot-budget.ts'
import { SlotsHeard, placementOf } from './slot-standing.ts'
import { layersUnfit, settledWorkers, type ChildName } from './workers.ts'
import { probeDurableFiles } from '@omne-harness/sqlite-provider'

type Line = Readonly<Record<string, unknown>>

/** Asks the storage service, or one worker by its slot (the first when none is named); null: that process is not running. */
export type AskChild = (
  role: 'storage' | 'worker',
  topic: string,
  asking: unknown,
  slot?: number,
) => Promise<Line[] | null>

export type DaemonOptions = RunServeOptions &
  Readonly<{
    port: number
    children?: (ask: AskChild, workers: number) => void
  }>

function assemblyFiles(options: DaemonOptions): ChildFiles {
  const distribution = join(options.stateRoot, 'daemon-distribution.json')
  writeFileSync(distribution, JSON.stringify(options.distribution), { mode: 0o600 })
  if (options.operator === undefined) return { distribution }
  const operator = join(options.stateRoot, 'daemon-operator.json')
  writeFileSync(operator, JSON.stringify(options.operator), { mode: 0o600 })
  return { distribution, operator }
}

function entryPortOf(rows: readonly PluginRow[]): number | undefined {
  const entry = rows.find(row => row.plugin === 'serverEntryRow')
  const port = (entry?.config as Record<string, unknown> | null | undefined)?.['listenPort']
  return typeof port === 'number' ? port : undefined
}

/** A worker judged stopped is killed: its socket may still take requests the stopped process never reads. */
function beatWorkers(
  children: Children,
  slots: readonly ChildName[],
  liveness: Liveness,
  stderr: (line: string) => void,
  telling: () => (slot: number) => object,
  judged: (slot: number) => void,
): ReturnType<typeof setInterval> {
  const heartbeat = setInterval(() => {
    const tell = telling()
    const stopped = new Set(liveness.tick())
    for (const slot of slots) {
      const child = children.of(slot)
      if (child === undefined) continue
      if (stopped.has(slot.slot as number)) {
        judged(slot.slot as number)
        stderr(`daemon: worker ${String(slot.slot)} stopped answering; killing it`)
        child.process.kill('SIGKILL')
        continue
      }
      if (child.process.connected)
        child.process.send({ control: 'ping', ...tell(slot.slot as number) })
    }
  }, WORKER_HEARTBEAT.everyMs)
  heartbeat.unref?.()
  return heartbeat
}

/** Serves clients on the port the tree's entry names, on the loopback address. */
async function listenDoor(front: Front, port: number | undefined): Promise<Server> {
  const door = createServer()
  front.serve(door)
  await new Promise<void>((resolve, reject) => {
    door.once('error', reject)
    door.listen(port, '127.0.0.1', () => {
      door.off('error', reject)
      resolve()
    })
  })
  return door
}

const result = (exitCode: ServeResult['exitCode'], accepting: boolean): ServeResult => ({
  exitCode,
  accepting,
  barrierCalls: 0,
  startedRows: [],
  appliedRows: [],
  implementations: { real: 0, 'contract-double': 0, 's0-double': 0 },
})

type DurabilityProbe =
  | Awaited<ReturnType<typeof probeDurableFiles>>
  | Readonly<{ unreadable: string }>

type Prepared = Readonly<{
  tree: ReturnType<typeof loadTree>
  lock: Readonly<{ release(): void }>
  durability: DurabilityProbe
}>

async function prepared(options: DaemonOptions): Promise<Prepared | undefined> {
  const { stderr, stateRoot } = options
  const said = (error: unknown): undefined =>
    void stderr(`daemon: ${error instanceof Error ? error.message : String(error)}`)
  const allowlist = [
    ...RELEASE_ALLOWLIST,
    ...Object.keys(options.extraPlugins ?? {}),
    'executionHost',
    'telemetry',
  ]
  let tree
  try {
    tree = loadTree(options.distribution, options.operator, allowlist)
  } catch (error) {
    return said(error)
  }
  const opened = await openState(stateRoot, tree.rows, line => stderr(`daemon: ${line}`))
  if (opened.kind === 'refused') return void stderr(`daemon: ${opened.reason}`)
  try {
    prepareTreeDirectory(pluginRows(tree.rows))
  } catch (error) {
    said(error)
    opened.lock.release()
    return undefined
  }
  const durability = await probeDurableFiles(stateRoot).catch((error: unknown) => ({
    unreadable: String((error as { code?: unknown }).code ?? error),
  }))
  return { tree, lock: opened.lock, durability }
}

type Cast = Readonly<{
  workers: number
  files: ChildFiles
  storage: ChildName
  slots: readonly ChildName[]
  names: readonly ChildName[]
  liveness: Liveness
  front: Front
  children: Children
  heard: SlotsHeard
  budget: Budget
  starts: SlotStarts
  swaps: unknown[]
  cameUp: (slot: number) => Promise<void>
}>

/** The slots past the first: each starts when the door needs it, and takes calls once it has the swaps it missed. */
class SlotStarts {
  readonly #starting = new Map<number, Promise<boolean>>()
  readonly #children: () => Children
  readonly #live: (slot: number) => boolean
  readonly #cameUp: (slot: number) => Promise<void>
  #stopped = false

  constructor(
    children: () => Children,
    live: (slot: number) => boolean,
    cameUp: (slot: number) => Promise<void>,
  ) {
    this.#children = children
    this.#live = live
    this.#cameUp = cameUp
  }

  stop(): void {
    this.#stopped = true
  }

  inFlight(slot: number): boolean {
    return this.#starting.has(slot)
  }

  status(slot: number): SlotStatus {
    if (this.#starting.has(slot)) return 'starting'
    if (this.#children().of({ role: 'worker', slot }) === undefined) return 'cold'
    return this.#live(slot) ? 'up' : 'down'
  }

  start(slot: number): Promise<boolean> {
    if (this.#stopped) return Promise.resolve(false)
    const at = this.status(slot)
    if (at !== 'cold') return this.#starting.get(slot) ?? Promise.resolve(at === 'up')
    const name: ChildName = { role: 'worker', slot }
    const up = this.#children()
      .start(name)
      .then(async child => {
        if (child === undefined || this.#stopped) {
          if (child !== undefined && this.#children().of(name) === child)
            child.process.kill('SIGKILL')
          return false
        }
        this.#starting.delete(slot)
        await this.#cameUp(slot)
        return true
      })
      .finally(() => this.#starting.delete(slot))
    this.#starting.set(slot, up)
    return up
  }
}

const childDeadlines = (
  options: DaemonOptions,
): Pick<ChildSetting, 'drainDeadlineMs' | 'rootDisposalDeadlineMs' | 'dependencyDeadlineMs'> => ({
  ...(options.drainDeadlineMs === undefined ? {} : { drainDeadlineMs: options.drainDeadlineMs }),
  ...(options.rootDisposalDeadlineMs === undefined
    ? {}
    : { rootDisposalDeadlineMs: options.rootDisposalDeadlineMs }),
  ...(options.dependencyDeadlineMs === undefined
    ? {}
    : { dependencyDeadlineMs: options.dependencyDeadlineMs }),
})

/** Asks a worker to let a unit go. One that is not there, has work on the unit or does not say in time keeps it. */
async function leaves(worker: Child | undefined, unit: string): Promise<boolean> {
  if (worker === undefined) return false
  const said = Promise.withResolvers<boolean>()
  void askChild(worker, UNIT_TOPIC)({ leave: unit }, line => said.resolve(line['gone'] === true))
    .catch(() => undefined)
    .finally(() => said.resolve(false))
  return (await withDeadline(said.promise, UNIT_LEAVE_MS)) === true
}

const machineOf = () => ({ cores: availableParallelism(), memoryBytes: totalmem() })

function castOf(
  options: DaemonOptions,
  rule: BudgetRule | undefined,
  durability: DurabilityProbe,
): Cast {
  const { stderr, stateRoot } = options
  const { workers, distribution } = settledWorkers(options.distribution, machineOf())
  const files = assemblyFiles({ ...options, distribution })
  const storage: ChildName = { role: 'storage' }
  const slots: ChildName[] = Array.from({ length: workers }, (_, at) => ({
    role: 'worker',
    slot: at + 1,
  }))
  const heard = new SlotsHeard()
  const budget = budgetFor(
    rule,
    slots.map(each => each.slot as number),
    [1],
  )
  const liveness = new Liveness(WORKER_HEARTBEAT, () =>
    /* wall-clock: operation-timing -- the ticks of the worker heartbeat and whether one came late */ performance.now(),
  )
  const alive = (slot: number): boolean =>
    children.of({ role: 'worker', slot }) !== undefined && liveness.serves(slot)
  const swaps: unknown[] = []
  const cameUp = async (slot: number): Promise<void> => {
    const child = children.of({ role: 'worker', slot })
    for (const asking of swaps)
      if (child !== undefined) await askChild(child, 'control')(asking, () => undefined)
    budget.started(slot)
    liveness.ready(slot)
    front.reassign()
  }
  const starts = new SlotStarts(
    () => children,
    alive,
    async slot => {
      await cameUp(slot)
      const pid = children.of({ role: 'worker', slot })?.pid ?? 0
      options.write({ kind: 'child-started', role: 'worker', slot, pid })
    },
  )
  const front = new Front({
    stateRoot,
    slots,
    live: alive,
    write: record => options.write(record),
    stderr,
    named: options.instance === 'lab',
    status: slot => starts.status(slot),
    start: slot => starts.start(slot),
    busyAt: SLOT_SPAWN_AT_BUSY,
    leave: (slot, unit) => leaves(children.of({ role: 'worker', slot }), unit),
    adopt: (slot, unit, pause) => {
      const child = children.of({ role: 'worker', slot })
      if (child === undefined) return
      const asking = pause === undefined ? { adopt: unit } : { adopt: unit, pause }
      void askChild(child, UNIT_TOPIC)(asking, line => {
        if (typeof line['owner'] === 'string') front.heldBy(unit, line['owner'])
      })
    },
    stay: (slot, unit) => {
      const child = children.of({ role: 'worker', slot })
      if (child !== undefined) void askChild(child, UNIT_TOPIC)({ stay: unit }, () => undefined)
    },
  })
  const rawLineWriter = (options.write as { writeRawLine?: (line: string) => void }).writeRawLine
  const children = new Children({
    stateRoot,
    readinessTimeoutMs: options.readinessTimeoutMs,
    shutdownDeadlineMs: options.shutdownDeadlineMs,
    ...childDeadlines(options),
    files,
    env: { ...process.env, OMNE_DURABILITY_PROBE: JSON.stringify(durability) },
    forward: record => options.write(record),
    ...(rawLineWriter === undefined ? {} : { forwardLine: rawLineWriter }),
    stderr,
    announce: (from, message) => front.announced(from, message),
    onAlive: from => {
      if (from.slot !== undefined) liveness.answered(from.slot)
    },
    onBeat: (from, said) => {
      if (from.slot === undefined) return
      front.beat(from.slot, said)
      heard.said(from.slot, said)
      budget.said(from.slot, said)
    },
  })
  const names = [storage, ...slots]
  return {
    workers,
    files,
    storage,
    slots,
    names,
    liveness,
    front,
    children,
    heard,
    budget,
    starts,
    swaps,
    cameUp,
  }
}

type StartUp = 'up' | 'stopped' | Readonly<{ failed: string }>

const stopReason = (stop: AbortSignal): string =>
  typeof stop.reason === 'string' ? stop.reason : 'stop signal'

async function upOf(
  asked: Promise<'stop'>,
  work: Promise<Child | undefined>,
  failed: string,
): Promise<'up' | 'stopped' | { failed: string }> {
  const got = await Promise.race([asked, work])
  if (got === 'stop') return 'stopped'
  return got === undefined ? { failed } : 'up'
}

function tellWorker(worker: Child | undefined): StartUp {
  if (worker === undefined) return { failed: 'a worker' }
  if (worker.process.connected) worker.process.send?.({ control: 'storage-ready' })
  return 'up'
}

export type StartCast = Readonly<{
  children: Pick<Children, 'start' | 'of'>
  storage: ChildName
  slots: readonly ChildName[]
  liveness: Pick<Liveness, 'ready'>
}>

export async function notUp(
  { children, storage, slots, liveness }: StartCast,
  stop: AbortSignal,
): Promise<StartUp> {
  const asked = stopAsked(stop)
  const [first] = slots
  if (first === undefined) return { failed: 'a worker' }
  const storageStart = upOf(asked, children.start(storage), 'the storage service')
  const firstStart = upOf(asked, children.start(first, { OMNE_WAIT_STORAGE_IPC: '1' }), 'a worker')
  const storageUp = await storageStart
  if (storageUp !== 'up') return storageUp
  const told = tellWorker(children.of(first))
  if (told !== 'up') return told
  const firstUp = await firstStart
  if (firstUp !== 'up') return firstUp
  liveness.ready(first.slot as number)
  return 'up'
}

function externalsOf(
  options: DaemonOptions,
  cast: Cast,
  ask: AskChild,
): (asking: unknown, tell: (line: Line) => void) => Promise<void> {
  let busy = false
  return async (asking, tell) => {
    const refuse = (reason: string, detail: string): void =>
      tell({ kind: 'result', outcome: 'refused', reason, detail })
    const parsed = externalRequest.safeParse(asking)
    if (!parsed.success) return refuse('bad-request', parsed.error.issues[0]?.message ?? '')
    const file = cast.files.operator
    if (file === undefined || options.operator === undefined)
      return refuse('no-operator-layer', 'this daemon started without an operator layer')
    if (busy) return refuse('busy', 'another external request is in flight')
    busy = true
    try {
      const before = readFileSync(file, 'utf8')
      const layer = layerWith(
        JSON.parse(before) as Layer,
        options.distribution as Parameters<typeof layerWith>[1],
        parsed.data,
      )
      writeFileSync(file, JSON.stringify(layer), { mode: 0o600 })
      const running = cast.slots.filter(slot => cast.children.of(slot) !== undefined)
      const answers = await Promise.all(
        running.map(async slot => ({
          slot: slot.slot as number,
          lines: (await ask('worker', 'control', parsed.data, slot.slot as number)) ?? [],
        })),
      )
      const result = (lines: readonly Line[]) => lines.find(line => line['kind'] === 'result')
      const refused = answers.filter(
        each => result(each.lines)?.['outcome'] === 'refused' && parsed.data.action === 'add',
      )
      if (refused.length > 0) {
        writeFileSync(file, before, { mode: 0o600 })
        const back = { op: 'external', action: 'remove', id: parsed.data.id }
        await Promise.all(
          answers
            .filter(each => result(each.lines)?.['outcome'] === 'added')
            .map(each => ask('worker', 'control', back, each.slot)),
        )
        tell(result(refused[0]?.lines ?? []) ?? { kind: 'result', outcome: 'refused' })
        return
      }
      tell({
        kind: 'result',
        outcome: parsed.data.action === 'add' ? 'added' : 'removed',
        id: parsed.data.id,
        workers: answers.map(each => ({ slot: each.slot, ...result(each.lines) })),
      })
    } finally {
      busy = false
    }
  }
}

export function swapsAfter(swaps: readonly unknown[], done: unknown): unknown[] {
  const rowOf = (asking: unknown) =>
    typeof asking === 'object' && asking !== null ? Reflect.get(asking, 'row') : undefined
  const row = rowOf(done)
  return [...swaps.filter(each => row === undefined || rowOf(each) !== row), done]
}

const isStatusRequest = (asking: unknown): boolean =>
  typeof asking === 'object' && asking !== null && Reflect.get(asking, 'op') === 'status'

async function statusOf(options: DaemonOptions, cast: Cast, ask: AskChild): Promise<Line> {
  const running = cast.slots.filter(slot => cast.children.of(slot) !== undefined)
  const first = running[0]
  const told =
    first === undefined ? null : await ask('worker', 'control', { op: 'status' }, first.slot)
  const external = told?.find(line => line['kind'] === 'status')?.['external'] ?? null
  return {
    kind: 'status',
    serving: true,
    pid: process.pid,
    port: options.port,
    storage: { pid: cast.children.of(cast.storage)?.pid ?? null },
    workers: cast.slots.map(slot => ({
      slot: slot.slot,
      pid: cast.children.of(slot)?.pid ?? null,
    })),
    external,
  }
}

type Served = Readonly<{
  heartbeat: ReturnType<typeof setInterval>
  door: Server
  control: Awaited<ReturnType<typeof openControl>> | undefined
}>

async function serving(options: DaemonOptions, cast: Cast, port: number): Promise<Served> {
  const { stderr, stateRoot } = options
  const { children, storage, slots, names, workers } = cast
  const placement = placementOf(options.distribution)
  const heartbeat = beatWorkers(
    children,
    slots,
    cast.liveness,
    stderr,
    () => {
      const turn = cast.budget.turn()
      return slot => ({ slots: cast.heard.all(), placement, budget: turn.get(slot) })
    },
    slot => cast.front.judged(slot),
  )
  const door = await listenDoor(cast.front, port)
  const ask: AskChild = async (role, topic, asking, slot) => {
    const child = children.of(role === 'storage' ? storage : { role, slot: slot ?? 1 })
    if (child === undefined) return null
    const lines: Line[] = []
    await askChild(child, topic)(asking, line => lines.push(line))
    return lines
  }
  const externals = externalsOf(options, cast, ask)
  const control = await openControl(
    stateRoot,
    withStop(
      async (asking, tell) => {
        if (isExternalRequest(asking)) return externals(asking, tell)
        if (isStatusRequest(asking)) return tell(await statusOf(options, cast, ask))
        const swap =
          typeof asking === 'object' &&
          asking !== null &&
          (asking as { op?: unknown }).op === 'swap'
        if (!swap) {
          for (const line of (await ask('worker', 'control', asking)) ?? []) tell(line)
          return
        }
        const answers = await Promise.all(
          cast.slots
            .filter(slot => children.of(slot) !== undefined)
            .map(slot => ask('worker', 'control', asking, slot.slot as number)),
        )
        const lines = answers.flatMap(each => each ?? [])
        const refused = lines.filter(
          line => line['kind'] === 'result' && line['outcome'] !== 'swapped',
        )
        if (refused.length === 0)
          cast.swaps.splice(0, cast.swaps.length, ...swapsAfter(cast.swaps, asking))
        for (const line of lines) if (!refused.includes(line)) tell(line)
        for (const line of refused) tell(line)
      },
      reason => options.controlStop?.(reason),
    ),
  ).catch((error: unknown) => {
    stderr(
      `daemon: the control port is not open: ${error instanceof Error ? error.message : String(error)}`,
    )
    return undefined
  })
  if (control !== undefined) options.write({ kind: 'control-port', open: true })
  options.children?.(ask, workers)
  stampState(stateRoot)
  options.write({
    kind: 'startup-result',
    profile: 'daemon',
    scope: 'serving',
    accepting: true,
    outcome: 'ready',
    port: options.port,
    workers,
    running: slots.filter(slot => children.of(slot) !== undefined).length,
    children: names
      .filter(name => children.of(name) !== undefined)
      .map(name => ({ ...name, accepting: true, pid: children.of(name)?.pid ?? 0 })),
  })
  setImmediate(flushCompileCache)
  return { heartbeat, door, control }
}

function cleanFiles(options: DaemonOptions, cast: Cast, lock: Prepared['lock']): void {
  rmSync(cast.files.distribution, { force: true })
  if (cast.files.operator !== undefined) rmSync(cast.files.operator, { force: true })
  for (const name of cast.names) rmSync(socketOf(options.stateRoot, name), { force: true })
  lock.release()
}

export async function stopStartedChildren(
  children: Pick<Children, 'of'>,
  names: readonly ChildName[],
  limitMs: number,
): Promise<(ChildName & ChildEnd)[]> {
  const started = names.filter(name => children.of(name) !== undefined)
  return stopAll(children, started, () => limitMs)
}

async function abortStart(
  options: DaemonOptions,
  cast: Cast,
  lock: Prepared['lock'],
  outcome: 'failed' | 'stopped',
): Promise<ServeResult> {
  cast.starts.stop()
  const stopped = await stopStartedChildren(
    cast.children,
    cast.names,
    childStopLimitOf(options, false),
  )
  const settled = stopped.every(each => each.overall === 'settled')
  cleanFiles(options, cast, lock)
  options.write({
    kind: 'startup-result',
    profile: 'daemon',
    scope: 'serving',
    accepting: false,
    outcome,
  })
  options.write({
    kind: 'shutdown-result',
    overall: settled ? 'settled' : 'incomplete',
    children: stopped,
  })
  return result(outcome === 'stopped' ? 4 : 3, false)
}

async function wound(
  options: DaemonOptions,
  cast: Cast,
  served: Served,
  ended: Readonly<{ loop: Awaited<ReturnType<typeof supervise>>; lock: Prepared['lock'] }>,
): Promise<boolean> {
  const { children, names, starts } = cast
  const { loop, lock } = ended
  starts.stop()
  await served.control?.close()
  const doorClosed = new Promise<void>(resolve => {
    served.door.close(() => resolve())
  })
  served.door.closeIdleConnections()
  if (loop !== undefined) options.write(loop)
  const started = names.filter(name => children.of(name) !== undefined)
  const starting = new Set(
    started
      .filter(name => name.slot !== undefined && starts.inFlight(name.slot))
      .map(name => name.slot),
  )
  for (const { slot, exited } of started.flatMap(name => children.of(name) ?? []))
    if (slot !== undefined) void exited.then(() => cast.liveness.fell(slot))
  const drains = started.filter(({ slot }) => slot !== undefined && cast.liveness.serves(slot))
  const stopNow = options.stopNow ?? new AbortController().signal
  const tell = () => {
    if (drains.length > 0)
      options.stderr('serve: stop requested again: the calls in flight are not waited for')
    for (const { process: to } of drains.flatMap(name => children.of(name) ?? []))
      if (to.connected) to.send({ control: STOP_NOW_WORD })
  }
  if (stopNow.aborted) tell()
  else stopNow.addEventListener('abort', tell, { once: true })
  const stopped = await stopAll(
    children,
    started,
    name => childStopLimitOf(options, drains.includes(name)),
    { stopNow, limitMs: childStopLimitOf(options, false) },
  )
  stopNow.removeEventListener('abort', tell)
  clearInterval(served.heartbeat)
  served.door.closeAllConnections()
  await doorClosed
  const left = stopped.filter(
    each => each.overall === 'settled' || each.slot === undefined || !starting.has(each.slot),
  )
  const settled = left.every(each => each.overall === 'settled')
  cleanFiles(options, cast, lock)
  options.write({
    kind: 'shutdown-result',
    overall: settled ? 'settled' : 'incomplete',
    children: left,
  })
  return settled
}

/** What a daemon starts from; nothing when it may not start, which it has then said. */
async function readied(
  options: DaemonOptions,
): Promise<Readonly<{ ready: Prepared; cast: Cast }> | undefined> {
  const ready = await prepared(options)
  if (ready === undefined) return undefined
  const { workers, distribution } = settledWorkers(options.distribution, machineOf())
  const kept = pluginRows(ready.tree.rows).find(row => row.plugin === 'storageRow')?.config
  const rule = budgetOf(distribution, kept, workers)
  const unfit = layersUnfit() ?? unfitOf(rule, workers)
  if (unfit === undefined) return { ready, cast: castOf(options, rule, ready.durability) }
  options.stderr(`daemon: ${unfit}`)
  ready.lock.release()
  return undefined
}

async function serveCast(
  options: DaemonOptions,
  ready: Prepared,
  cast: Cast,
): Promise<ServeResult> {
  const { children, liveness, front } = cast
  const port = entryPortOf(pluginRows(ready.tree.rows)) ?? options.port
  const served = await serving(options, cast, port)
  const loop = await supervise(
    children,
    options.stop,
    options.write,
    (slot, pid, end) => {
      liveness.fell(slot)
      cast.heard.gone(slot)
      cast.budget.fell(slot)
      const owner = { role: 'worker', slot: slot - 1 }
      front.fell(slot, { pid, ...end }, tracedFallOf(options.stateRoot, owner, pid))
      front.reassign()
    },
    async (name, accepting) => {
      if (accepting && name.slot !== undefined) await cast.cameUp(name.slot)
      front.reassign()
    },
  )
  if (loop === undefined) options.stderr(`serve: stop requested: ${stopReason(options.stop)}`)
  const settled = await wound(options, cast, served, { loop, lock: ready.lock })
  if (loop !== undefined) return result(3, true)
  return result(settled ? 0 : 5, true)
}

/** Starts the storage service and the workers, and answers clients through this process. */
export async function runDaemon(options: DaemonOptions): Promise<ServeResult> {
  const wrongInstance = refusedInstance(options.stateRoot, options.instance ?? 'release')
  if (wrongInstance !== undefined) {
    options.stderr(`serve: ${wrongInstance}`)
    return result(3, false)
  }
  const made = await readied(options)
  if (made === undefined) return result(2, false)
  const { ready, cast } = made
  const started = await notUp(cast, options.stop)
  if (started === 'up') return serveCast(options, ready, cast)
  if (started === 'stopped') {
    options.stderr(`serve: stop requested: ${stopReason(options.stop)}`)
    return abortStart(options, cast, ready.lock, 'stopped')
  }
  options.stderr(`daemon: ${started.failed} did not come up`)
  return abortStart(options, cast, ready.lock, 'failed')
}
