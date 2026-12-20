import { readFile } from 'node:fs/promises'
import { Worker } from 'node:worker_threads'
import { loadQuickJSWasm, type CodemodeWasmModule } from '@earendil-works/pi-codemode'
import {
  GuestFunction,
  type GuestCallOptions,
  type GuestData,
  type GuestHandle,
  type GuestLimits,
  type GuestLoaded,
  type GuestModules,
  type GuestOutcome,
  type GuestReadiness,
  type GuestUnit,
  type GuestValue,
  type HostBridge,
} from '@omne-harness/execution-environment-contract'
import {
  stepCall,
  stepThread,
  type CallState,
  type ThreadEvent,
  type ThreadState,
} from './guest-state.ts'
import type { Carried, FromWorker, Path, ToWorker } from './guest-wire.ts'

export const defaultGuestLimits: GuestLimits = Object.freeze({
  loadMs: 5_000,
  memoryBytes: 256 * 1024 * 1024,
  stackBytes: 256 * 1024,
  bridgeCalls: 1_000,
  bridgeBytes: 64 * 1024 * 1024,
  interruptGraceMs: 2_000,
  idleMs: 5 * 60_000,
})

export type GuestModulesOptions = Readonly<{
  wasm?: () => Promise<CodemodeWasmModule>
  limits?: Partial<GuestLimits>
  workerUrl?: URL
}>

export type GuestModulesHost = GuestModules & Readonly<{ close(): Promise<void> }>

type Wire = Extract<FromWorker, { type: 'settled' }>['outcome']
type Unavailable = Readonly<{ kind: 'unavailable'; reason: string }>
type Reply =
  | Extract<FromWorker, { type: 'loaded' | 'load-refused' | 'settled' | 'unloaded' }>
  | Unavailable
  | Readonly<{ kind: 'timed-out' | 'terminated' }>
type Request = {
  id: number
  state: CallState
  call: boolean
  host?: HostBridge
  done(reply: Reply): void
}
type Thread = {
  tenant: string
  state: ThreadState
  worker?: Worker | undefined
  queued: (() => void)[]
  inflight: Map<number, Request>
  idle?: ReturnType<typeof setTimeout>
  exited?: Promise<void>
}
type Produced = Readonly<{
  parent: number
  args: readonly GuestValue[]
  ports?: GuestCallOptions['ports']
  host: HostBridge
  paths: ReadonlyMap<string, number>
}>
type Rec = {
  tenant: string
  key: string
  unit: GuestUnit
  draining: boolean
  next: number
  alias: Map<number, number>
  exports: ReadonlyMap<string, number>
  produced: Produced[]
  worker?: Worker | undefined
  evaluating?: Promise<string | undefined> | undefined
}
type Sent = Readonly<{ id: number; reply: Promise<Reply> }>
type Engine = Readonly<{
  wasm: CodemodeWasmModule
  extensions: readonly Readonly<{ name: string; wasm: Uint8Array }>[]
  scripts: readonly Readonly<{ name: string; source: string }>[]
}>

/** What honest code takes for granted and reaches nothing of the host: text encoding, URLs, cloning, random numbers. */
const EXTENSIONS = ['encoding', 'url', 'structured-clone', 'crypto'] as const
const SCRIPTS = [
  ['fflate', () => new URL('../umd/index.js', import.meta.resolve('fflate'))],
  [
    'web-streams-polyfill',
    () => new URL(import.meta.resolve('web-streams-polyfill/dist/ponyfill.js')),
  ],
] as const

const pathKey = (path: Path) => JSON.stringify(path)
const unitKey = (tenant: string, key: string) => `${tenant}\n${key}`
const now = () =>
  /* wall-clock: operation-timing -- A call's deadline is an instant on the wall clock, the same one the worker reads. */ Date.now()
const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function place(root: unknown, path: Path, value: unknown): unknown {
  if (path.length === 0) return value
  let at = root as Record<string | number, unknown>
  for (const step of path.slice(0, -1)) at = at[step] as Record<string | number, unknown>
  at[path.at(-1) as string | number] = value
  return root
}

class GuestRuntime implements GuestModulesHost {
  private readonly threads = new Map<string, Thread>()
  private readonly units = new Map<string, Rec>()
  private next = 1
  private closed = false

  private readonly limits: GuestLimits
  private readonly readiness: GuestReadiness
  private readonly engine: Engine | undefined
  private readonly workerUrl: URL

  constructor(
    limits: GuestLimits,
    readiness: GuestReadiness,
    engine: Engine | undefined,
    workerUrl: URL,
  ) {
    this.limits = limits
    this.readiness = readiness
    this.engine = engine
    this.workerUrl = workerUrl
  }

  describe(): GuestReadiness {
    return this.readiness
  }

  async load(tenant: string, unit: GuestUnit): Promise<GuestLoaded> {
    if (this.readiness.kind !== 'ready')
      return { kind: 'unavailable', reason: this.readiness.reason }
    if (this.closed) return { kind: 'unavailable', reason: 'the guest modules are closed' }
    const key = unitKey(tenant, unit.key)
    if (this.units.has(key))
      return { kind: 'refused', reason: `${unit.key} is loaded already for this tenant` }
    const rec: Rec = {
      tenant,
      key: unit.key,
      unit,
      draining: false,
      next: 1,
      alias: new Map(),
      exports: new Map(),
      produced: [],
    }
    this.units.set(key, rec)
    const thread = this.threadOf(tenant)
    const reply = await this.send(rec, this.loadMessage(rec)).reply
    if (!('type' in reply) || reply.type !== 'loaded') {
      this.units.delete(key)
      if ('type' in reply && reply.type === 'load-refused')
        return { kind: 'refused', reason: reply.reason }
      return {
        kind: 'unavailable',
        reason: 'reason' in reply ? reply.reason : 'the thread of this tenant stopped',
      }
    }
    if (rec.draining || this.closed) {
      if (thread.worker !== undefined && this.threads.get(tenant)?.worker === thread.worker)
        await this.send(rec, { type: 'unload', unit: rec.key }).reply
      this.units.delete(key)
      if (![...this.units.values()].some(other => other.tenant === rec.tenant))
        this.event(thread, 'last-unloaded')
      return { kind: 'unavailable', reason: 'the guest modules are closed' }
    }
    rec.worker = thread.worker
    const { value, paths } = this.bring(rec, reply.exports)
    rec.exports = paths
    return {
      kind: 'loaded',
      handle: { tenant, unit: unit.key },
      exports: value as Readonly<Record<string, GuestValue>>,
    }
  }

  async call(
    handle: GuestHandle,
    fn: GuestFunction,
    args: readonly GuestValue[],
    options: GuestCallOptions,
  ): Promise<GuestOutcome> {
    const rec = this.units.get(unitKey(handle.tenant, handle.unit))
    if (rec === undefined || rec.draining || this.closed) return { kind: 'closed' }
    if (fn.unit !== rec.key)
      return {
        kind: 'unavailable',
        reason: 'the function is of another plugin, not of this handle',
      }
    const broken = await this.evaluated(rec)
    if (broken !== undefined) return { kind: 'unavailable', reason: broken }
    const sent = this.invoke(rec, fn.ref, args, options)
    if ('kind' in sent) return sent
    const stop = this.watch(this.threadOf(rec.tenant), sent.id, options.deadlineMs)
    const outcome = wire(await sent.reply)
    stop()
    if (outcome.kind !== 'answered') return outcome as GuestOutcome
    const { value, paths } = this.bring(rec, outcome.value as unknown as Carried)
    if (paths.size > 0) {
      const ports = options.ports === undefined ? {} : { ports: options.ports }
      rec.produced.push({ parent: fn.ref, args, host: options.host, paths, ...ports })
    }
    return { kind: 'answered', value }
  }

  async unload(handle: GuestHandle): Promise<void> {
    const key = unitKey(handle.tenant, handle.unit)
    const rec = this.units.get(key)
    if (rec === undefined) return
    rec.draining = true
    const thread = this.threadOf(rec.tenant)
    if (rec.worker !== undefined && rec.worker === thread.worker)
      await this.send(rec, { type: 'unload', unit: rec.key }).reply
    this.units.delete(key)
    if (![...this.units.values()].some(other => other.tenant === rec.tenant))
      this.event(thread, 'last-unloaded')
  }

  async close(): Promise<void> {
    this.closed = true
    await Promise.all(
      [...this.threads.values()].map(thread => {
        this.event(thread, 'last-unloaded')
        return thread.exited
      }),
    )
  }

  private loadMessage(rec: Rec): Readonly<Record<string, unknown>> {
    return { type: 'load', unit: rec.key, files: [...rec.unit.files], entry: rec.unit.entry }
  }

  private threadOf(tenant: string): Thread {
    const found = this.threads.get(tenant)
    if (found !== undefined) return found
    const made: Thread = { tenant, state: 'none', queued: [], inflight: new Map() }
    this.threads.set(tenant, made)
    return made
  }

  private finish(thread: Thread, request: Request, reply: Reply): void {
    if (!thread.inflight.delete(request.id)) return
    request.state = 'settled'
    request.done(reply)
    if (thread.inflight.size === 0) this.event(thread, 'all-settled')
  }

  private settled(
    thread: Thread,
    request: Request,
    reply: Extract<FromWorker, { type: 'settled' }>,
  ): void {
    const { outcome } = reply
    if (outcome.kind !== 'answered' && outcome.kind !== 'threw')
      return this.finish(thread, request, reply)
    const step = stepCall(request.state, outcome.kind)
    if (step === 'unreachable' || step.settle === undefined) return
    this.finish(thread, request, step.settle === 'timed-out' ? { kind: 'timed-out' } : reply)
  }

  private bridge(
    thread: Thread,
    worker: Worker,
    asked: Extract<FromWorker, { type: 'bridge' }>,
  ): void {
    const request = thread.inflight.get(asked.id)
    if (request?.host === undefined) return
    const reply = (json: string, fault?: string) => {
      if (thread.worker !== worker) return
      const answer: ToWorker = {
        type: 'answer',
        id: asked.id,
        seq: asked.seq,
        json,
        ...(fault === undefined ? {} : { fault }),
      }
      worker.postMessage(answer)
    }
    let input: GuestData
    try {
      input = JSON.parse(asked.input) as GuestData
    } catch {
      return reply('null', 'the input is not data')
    }
    request.host(asked.port, asked.method, input).then(
      answer => reply(JSON.stringify(answer ?? null)),
      (error: unknown) => reply('null', message(error)),
    )
  }

  private start(thread: Thread): void {
    const stop = new SharedArrayBuffer(4)
    const worker = new Worker(this.workerUrl, {
      workerData: { ...this.engine, limits: this.limits, stop },
    })
    thread.worker = worker
    let ready = false
    worker.on('message', (told: FromWorker) => {
      if (thread.worker !== worker) return
      if (told.type === 'ready') {
        ready = true
        return this.event(thread, 'started')
      }
      if (told.type === 'bridge') return this.bridge(thread, worker, told)
      const request = thread.inflight.get(told.id)
      if (request === undefined) return
      if (told.type === 'settled' && request.call) this.settled(thread, request, told)
      else this.finish(thread, request, told)
    })
    worker.on('error', () => {
      if (!ready && thread.worker === worker) this.event(thread, 'failed-to-start')
    })
    thread.exited = new Promise(resolve =>
      worker.once('exit', () => {
        resolve()
        if (thread.worker !== worker) return
        thread.worker = undefined
        this.event(thread, 'exited')
      }),
    )
    worker.unref()
  }

  private failInflight(thread: Thread): void {
    for (const request of thread.inflight.values()) {
      const reply: Reply = request.call
        ? { kind: 'terminated' }
        : { kind: 'unavailable', reason: 'the thread of this tenant stopped' }
      this.finish(thread, request, reply)
    }
  }

  private event(thread: Thread, happened: ThreadEvent, action?: () => void): void {
    const step = stepThread(thread.state, happened, thread.queued.length > 0)
    if (step === 'unreachable') return
    thread.state = step.state
    for (const effect of step.effects) {
      if (effect === 'queue' && action !== undefined) thread.queued.push(action)
      else if (effect === 'hand-over') {
        clearTimeout(thread.idle)
        action?.()
      } else if (effect === 'start') this.start(thread)
      else if (effect === 'hand-queued' || effect === 'fail-queued')
        for (const queued of thread.queued.splice(0)) queued()
      else if (effect === 'fail-running') this.failInflight(thread)
      else if (effect === 'count-idle') {
        clearTimeout(thread.idle)
        thread.idle = setTimeout(() => this.event(thread, 'idle-expired'), this.limits.idleMs)
        thread.idle.unref()
      } else if (effect === 'terminate') {
        clearTimeout(thread.idle)
        void thread.worker?.terminate()
      }
    }
  }

  private send(rec: Rec, told: Readonly<Record<string, unknown>>, call?: HostBridge): Sent {
    const thread = this.threadOf(rec.tenant)
    const id = this.next
    this.next += 1
    const reply = new Promise<Reply>(resolve => {
      const request: Request = {
        id,
        state: 'idle',
        call: call !== undefined,
        done: resolve,
        ...(call === undefined ? {} : { host: call }),
      }
      this.event(thread, 'want', () => {
        if (thread.state !== 'serving' || thread.worker === undefined) {
          resolve({ kind: 'unavailable', reason: 'the thread of this tenant does not start' })
          return
        }
        thread.inflight.set(id, request)
        if (request.call) request.state = 'running'
        thread.worker.postMessage({ ...told, id })
      })
    })
    return { id, reply }
  }

  private carry(
    rec: Rec,
    value: GuestValue,
    path: Path,
    functions: (readonly [Path, number])[],
    bytes: (readonly [Path, Uint8Array])[] = [],
  ): unknown {
    if (value instanceof Uint8Array) {
      bytes.push([path, value])
      return null
    }
    if (value instanceof GuestFunction) {
      const ref = value.unit === rec.key ? rec.alias.get(value.ref) : undefined
      if (ref === undefined)
        throw new Error('a function of another plugin, or of no evaluation, cannot be passed')
      functions.push([path, ref])
      return null
    }
    if (Array.isArray(value))
      return value.map((each: GuestValue, at) =>
        this.carry(rec, each, [...path, at], functions, bytes),
      )
    if (value !== null && typeof value === 'object')
      return Object.fromEntries(
        Object.entries(value).map(([name, each]) => [
          name,
          this.carry(rec, each, [...path, name], functions, bytes),
        ]),
      )
    return value
  }

  private bring(
    rec: Rec,
    carried: Carried,
  ): Readonly<{ value: GuestValue; paths: Map<string, number> }> {
    let value = JSON.parse(carried.json) as unknown
    const paths = new Map<string, number>()
    for (const [path, ref] of carried.functions) {
      const stable = rec.next
      rec.next += 1
      rec.alias.set(stable, ref)
      paths.set(pathKey(path), stable)
      value = place(value, path, new GuestFunction(rec.key, stable))
    }
    for (const [path, bytes] of carried.bytes ?? []) value = place(value, path, bytes)
    return { value: value as GuestValue, paths }
  }

  private invoke(
    rec: Rec,
    fn: number,
    args: readonly GuestValue[],
    options: GuestCallOptions,
  ): Sent | Unavailable {
    const ref = rec.alias.get(fn)
    if (ref === undefined)
      return { kind: 'unavailable', reason: 'this function is not in the evaluation that runs now' }
    const functions: (readonly [Path, number])[] = []
    const bytes: (readonly [Path, Uint8Array])[] = []
    let json: string
    try {
      json = JSON.stringify(this.carry(rec, args as GuestValue, [], functions, bytes))
    } catch (error) {
      return { kind: 'unavailable', reason: message(error) }
    }
    const ports = options.ports === undefined ? {} : { ports: options.ports }
    const told = {
      type: 'call',
      unit: rec.key,
      ref,
      args: { json, functions, ...(bytes.length === 0 ? {} : { bytes }) },
      deadline: options.deadlineMs,
      ...ports,
    }
    return this.send(rec, told, options.host)
  }

  private async evaluate(rec: Rec): Promise<string | undefined> {
    const thread = this.threadOf(rec.tenant)
    const reply = await this.send(rec, this.loadMessage(rec)).reply
    if (!('type' in reply) || reply.type !== 'loaded')
      return 'type' in reply && reply.type === 'load-refused'
        ? reply.reason
        : 'the thread of this tenant does not start'
    for (const [path, ref] of reply.exports.functions) {
      const stable = rec.exports.get(pathKey(path))
      if (stable !== undefined) rec.alias.set(stable, ref)
    }
    for (const produced of rec.produced) {
      const ports = produced.ports === undefined ? {} : { ports: produced.ports }
      const deadlineMs = now() + this.limits.loadMs
      const sent = this.invoke(rec, produced.parent, produced.args, {
        deadlineMs,
        host: produced.host,
        ...ports,
      })
      const outcome = 'kind' in sent ? sent : wire(await sent.reply)
      if (outcome.kind !== 'answered') return `evaluating it again failed: ${outcome.kind}`
      for (const [path, ref] of (outcome.value as unknown as Carried).functions) {
        const stable = produced.paths.get(pathKey(path))
        if (stable !== undefined) rec.alias.set(stable, ref)
      }
    }
    rec.worker = thread.worker
    return undefined
  }

  private evaluated(rec: Rec): Promise<string | undefined> {
    const thread = this.threadOf(rec.tenant)
    if (rec.worker !== undefined && rec.worker === thread.worker && thread.state === 'serving')
      return Promise.resolve(undefined)
    rec.evaluating ??= this.evaluate(rec).finally(() => {
      rec.evaluating = undefined
    })
    return rec.evaluating
  }

  private watch(thread: Thread, id: number, deadlineMs: number): () => void {
    const due = Math.max(0, deadlineMs - now())
    const timers = [
      setTimeout(() => {
        const request = thread.inflight.get(id)
        const step = request === undefined ? 'unreachable' : stepCall(request.state, 'deadline')
        if (request !== undefined && step !== 'unreachable') request.state = step.state
      }, due),
      setTimeout(() => {
        const request = thread.inflight.get(id)
        const step = request === undefined ? 'unreachable' : stepCall(request.state, 'unresponsive')
        if (request === undefined || step === 'unreachable' || step.settle === undefined) return
        this.event(thread, 'unresponsive')
        this.finish(thread, request, { kind: 'timed-out' })
      }, due + this.limits.interruptGraceMs),
    ]
    for (const timer of timers) timer.unref()
    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }
}

const wire = (reply: Reply): Wire | GuestOutcome =>
  'type' in reply
    ? reply.type === 'settled'
      ? reply.outcome
      : { kind: 'unavailable', reason: 'the worker answered out of turn' }
    : reply

export async function createGuestModules(
  options: GuestModulesOptions = {},
): Promise<GuestModulesHost> {
  const limits: GuestLimits = Object.freeze({ ...defaultGuestLimits, ...options.limits })
  const workerUrl = options.workerUrl ?? new URL('./guest-worker.js', import.meta.url)
  try {
    const wasm = await (options.wasm ?? loadQuickJSWasm)()
    const extensions = await Promise.all(
      EXTENSIONS.map(async name => ({
        name,
        wasm: new Uint8Array(
          await readFile(new URL(import.meta.resolve(`quickjs-wasi/${name}.so`))),
        ),
      })),
    )
    const scripts = await Promise.all(
      SCRIPTS.map(async ([name, url]) => ({ name, source: await readFile(url(), 'utf8') })),
    )
    return new GuestRuntime(limits, { kind: 'ready' }, { wasm, extensions, scripts }, workerUrl)
  } catch (error) {
    const reason = `the engine does not load here: ${message(error)}`
    return new GuestRuntime(limits, { kind: 'unqualified', reason }, undefined, workerUrl)
  }
}
