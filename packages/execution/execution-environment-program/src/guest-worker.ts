import { parentPort, workerData } from 'node:worker_threads'
import type { CodemodeWasmModule } from '@earendil-works/pi-codemode'
import { EvalFlags, JSException, QuickJS, type Deferred, type JSValueHandle } from 'quickjs-wasi'
import { GUEST_PRELUDE } from './guest-prelude.ts'
import { GUEST_WEB } from './guest-web.ts'
import type { Carried, Failure, FromWorker, Path, ToWorker, WorkerLimits } from './guest-wire.ts'

const data = workerData as Readonly<{
  wasm: CodemodeWasmModule
  extensions: readonly Readonly<{ name: string; wasm: Uint8Array }>[]
  scripts: readonly Readonly<{ name: string; source: string }>[]
  limits: WorkerLimits
  stop: SharedArrayBuffer
}>
const stop = new Int32Array(data.stop)
const limits = data.limits
const decoder = new TextDecoder('utf-8', { fatal: true })
const CLOSED = '{"outcome":"closed"}'
const now = () =>
  /* wall-clock: operation-timing -- A call's deadline is an instant on the wall clock, set by the host. */ Date.now()

type Call = {
  id: number
  deadline: number
  settled: boolean
  over: boolean
  waiting: Map<number, Deferred>
  seq: number
  calls: number
  bytes: number
  timer?: ReturnType<typeof setTimeout>
}
type Focus = { current: Call | undefined }
type Unit = {
  key: string
  vm: QuickJS
  focus: Focus
  carry: JSValueHandle
  bring: JSValueHandle
  ports: JSValueHandle
  bridge: JSValueHandle
  functions: Map<number, JSValueHandle>
  next: number
  calls: Map<number, Call>
  timers: Set<ReturnType<typeof setTimeout>>
  drain?: number
}

const units = new Map<string, Unit>()
const owner = new Map<number, Unit>()
const post = (message: FromWorker) => parentPort?.postMessage(message)
const bytesOf = (text: string) => Buffer.byteLength(text, 'utf8')
const fresh = (id: number, deadline: number): Call => ({
  id,
  deadline,
  settled: false,
  over: false,
  waiting: new Map(),
  seq: 0,
  calls: 0,
  bytes: 0,
})

function resolveIn(
  files: ReadonlyMap<string, Uint8Array>,
  base: string,
  specifier: string,
): string {
  if (!specifier.startsWith('./') && !specifier.startsWith('../'))
    throw new Error(`only files of this plugin can be imported, by a relative path: ${specifier}`)
  const parts = base.split('/').slice(0, -1)
  for (const part of specifier.split('/')) {
    if (part === '.' || part === '') continue
    if (part !== '..') parts.push(part)
    else if (parts.pop() === undefined) throw new Error(`the path leaves this plugin: ${specifier}`)
  }
  const name = parts.join('/')
  if (!files.has(name)) throw new Error(`${name} is not a file of this plugin`)
  return name
}

function interrupts(focus: Focus): () => boolean {
  return () => {
    if (Atomics.load(stop, 0) !== 0) return true
    const call = focus.current
    if (call === undefined) return false
    call.over ||= now() >= call.deadline
    return call.over
  }
}

const text = (handle: JSValueHandle, fallback: string) =>
  handle.consume(each => (each.isString ? each.toString() : fallback))

function failureOf(error: unknown): Failure {
  if (error instanceof JSException) {
    const told = { name: error.name, message: error.message }
    error.dispose()
    return told
  }
  if (typeof error === 'object' && error !== null && 'getProp' in error) {
    const handle = error as JSValueHandle
    if (handle.isString) return { name: 'Error', message: text(handle, '') }
    const told = {
      name: text(handle.getProp('name'), 'Error'),
      message: text(handle.getProp('message'), ''),
    }
    handle.dispose()
    return told
  }
  return { name: 'Error', message: error instanceof Error ? error.message : String(error) }
}

const told = (failure: Failure): string => `${failure.name}: ${failure.message}`

function carryOut(unit: Unit, value: JSValueHandle): Carried | Failure {
  const { vm } = unit
  const told = vm.callFunction(unit.carry, vm.undefined, value)
  try {
    const json = text(told.getProp('0'), 'null')
    if (bytesOf(json) > limits.bridgeBytes)
      return {
        name: 'RangeError',
        message: `the answer is larger than ${String(limits.bridgeBytes)} bytes`,
      }
    const paths = JSON.parse(text(told.getProp('1'), '[]')) as Path[]
    const functions = told.getProp('2')
    const refs = paths.map((path, at): readonly [Path, number] => {
      const ref = unit.next
      unit.next += 1
      unit.functions.set(ref, functions.getProp(String(at)))
      return [path, ref]
    })
    functions.dispose()
    const places = JSON.parse(text(told.getProp('3'), '[]')) as Path[]
    const buffers = told.getProp('4')
    const bytes = places.map((path, at): readonly [Path, Uint8Array] => [
      path,
      buffers.getProp(String(at)).consume(handle => handle.toUint8Array()),
    ])
    buffers.dispose()
    const size = bytes.reduce((sum, [, each]) => sum + each.byteLength, bytesOf(json))
    if (size > limits.bridgeBytes)
      return {
        name: 'RangeError',
        message: `the answer is larger than ${String(limits.bridgeBytes)} bytes`,
      }
    return { json, functions: refs, ...(bytes.length === 0 ? {} : { bytes }) }
  } finally {
    told.dispose()
  }
}

function carryIn(unit: Unit, carried: Carried): JSValueHandle {
  const { vm } = unit
  const source = vm.newString(carried.json)
  const value = vm.callFunction(unit.bring, vm.undefined, source)
  source.dispose()
  const placed: (readonly [Path, JSValueHandle, boolean])[] = [
    ...carried.functions.flatMap(([path, ref]) => {
      const fn = unit.functions.get(ref)
      return fn === undefined ? [] : [[path, fn, false] as const]
    }),
    ...(carried.bytes ?? []).map(([path, bytes]) => [path, vm.newUint8Array(bytes), true] as const),
  ]
  for (const [path, fn, made] of placed) {
    if (path.length === 0) continue
    const held: JSValueHandle[] = []
    let at = value
    for (const step of path.slice(0, -1)) {
      at = at.getProp(String(step))
      held.push(at)
    }
    vm.setProp(at, String(path.at(-1)), fn)
    for (const each of held) each.dispose()
    if (made) fn.dispose()
  }
  return value
}

function release(unit: Unit): void {
  units.delete(unit.key)
  for (const timer of unit.timers) clearTimeout(timer)
  for (const fn of unit.functions.values()) fn.dispose()
  for (const helper of [unit.carry, unit.bring, unit.ports, unit.bridge]) helper.dispose()
  unit.vm.dispose()
  if (unit.drain !== undefined) post({ type: 'unloaded', id: unit.drain })
}

function settle(
  unit: Unit,
  call: Call,
  outcome: Extract<FromWorker, { type: 'settled' }>['outcome'],
): void {
  if (call.settled) return
  call.settled = true
  clearTimeout(call.timer)
  unit.calls.delete(call.id)
  owner.delete(call.id)
  post({ type: 'settled', id: call.id, outcome })
  if (unit.drain !== undefined && unit.calls.size === 0) release(unit)
}

function threw(unit: Unit, call: Call, error: unknown): void {
  const told = failureOf(error)
  const late = call.over || now() >= call.deadline || Atomics.load(stop, 0) !== 0
  settle(unit, call, late ? { kind: 'timed-out' } : { kind: 'threw', ...told })
}

function within<T>(unit: Unit, call: Call, work: () => T): T {
  unit.focus.current = call
  try {
    return work()
  } finally {
    try {
      unit.vm.executePendingJobs()
    } finally {
      unit.focus.current = undefined
    }
  }
}

function bridgeOf(vm: QuickJS): JSValueHandle {
  return vm.newFunction('bridge', (id, port, method, input) => {
    const deferred = vm.newPromise()
    const unit = owner.get(id?.toNumber() ?? -1)
    const call = unit?.calls.get(id?.toNumber() ?? -1)
    if (call === undefined || call.settled) {
      deferred.resolve(vm.newString(CLOSED))
      return deferred.handle
    }
    const sent = input?.isString === true ? input.toString() : 'null'
    call.calls += 1
    call.bytes += bytesOf(sent)
    if (call.calls > limits.bridgeCalls || call.bytes > limits.bridgeBytes) {
      deferred.reject(vm.newError(new RangeError('the bridge allowance of this call is spent')))
      return deferred.handle
    }
    call.seq += 1
    call.waiting.set(call.seq, deferred)
    const name = (handle: JSValueHandle | undefined) =>
      handle?.isString === true ? handle.toString() : ''
    post({
      type: 'bridge',
      id: call.id,
      seq: call.seq,
      port: name(port),
      method: name(method),
      input: sent,
    })
    return deferred.handle
  })
}

/** A timer of the guest: it fires within the call that set it while that call runs, else within a short call of its own. */
function timerOf(unit: Unit): JSValueHandle {
  const { vm } = unit
  return vm.newFunction('timer', ms => {
    const deferred = vm.newPromise()
    const owner = unit.focus.current
    const wait = ms !== undefined && vm.typeof(ms) === 'number' ? Math.max(0, ms.toNumber()) : 0
    const timer = setTimeout(() => {
      unit.timers.delete(timer)
      if (!units.has(unit.key)) return
      const call = owner !== undefined && !owner.settled ? owner : fresh(-1, now() + limits.loadMs)
      within(unit, call, () => deferred.resolve(vm.undefined))
    }, wait)
    unit.timers.add(timer)
    return deferred.handle
  })
}

async function load(message: Extract<ToWorker, { type: 'load' }>): Promise<void> {
  const files = new Map(message.files)
  const focus: Focus = { current: undefined }
  const refuse = (reason: string) => post({ type: 'load-refused', id: message.id, reason })
  let vm: QuickJS
  try {
    vm = await QuickJS.create({
      wasm: data.wasm,
      memoryLimit: limits.memoryBytes,
      maxStackSize: limits.stackBytes,
      extensions: [...data.extensions],
      interruptHandler: interrupts(focus),
      moduleLoader: {
        normalize: (base: string, specifier: string) => resolveIn(files, base, specifier),
        load: (name: string) => decoder.decode(files.get(name) ?? new Uint8Array()),
      },
    })
  } catch (error) {
    refuse(error instanceof Error ? error.message : String(error))
    return
  }
  try {
    for (const script of data.scripts) vm.evalCode(script.source, `<${script.name}>`).dispose()
    vm.evalCode(GUEST_WEB, '<web>').dispose()
  } catch (error) {
    vm.dispose()
    refuse(
      `the web objects of the domain do not load: ${error instanceof Error ? error.message : String(error)}`,
    )
    return
  }
  const helpers = vm.evalCode(GUEST_PRELUDE, '<prelude>')
  const unit: Unit = {
    key: message.unit,
    vm,
    focus,
    carry: helpers.getProp('carry'),
    bring: helpers.getProp('bring'),
    ports: helpers.getProp('ports'),
    bridge: bridgeOf(vm),
    functions: new Map(),
    next: 1,
    calls: new Map(),
    timers: new Set(),
  }
  const install = helpers.getProp('install')
  const timer = timerOf(unit)
  vm.callFunction(install, vm.undefined, timer).dispose()
  install.dispose()
  timer.dispose()
  helpers.dispose()
  const call = fresh(message.id, now() + limits.loadMs)
  const fail = (reason: string) => {
    release(unit)
    refuse(reason)
  }
  let module: JSValueHandle
  try {
    const source = decoder.decode(files.get(message.entry) ?? new Uint8Array())
    module = within(unit, call, () => vm.evalCode(source, message.entry, EvalFlags.TYPE_MODULE))
  } catch (error) {
    fail(told(failureOf(error)))
    return
  }
  if (module.promiseState === 0) {
    module.dispose()
    fail('the module waits at its top level for something that does not come while it loads')
    return
  }
  const evaluated = await vm.resolvePromise(module)
  module.dispose()
  if ('error' in evaluated) {
    fail(told(failureOf(evaluated.error)))
    return
  }
  let exports: Carried | Failure
  try {
    exports = within(unit, call, () => carryOut(unit, evaluated.value))
  } catch (error) {
    fail(told(failureOf(error)))
    return
  } finally {
    evaluated.value.dispose()
  }
  if (!('json' in exports)) {
    fail(exports.message)
    return
  }
  units.set(unit.key, unit)
  post({ type: 'loaded', id: message.id, exports })
}

function invoke(
  unit: Unit,
  call: Call,
  message: Extract<ToWorker, { type: 'call' }>,
  fn: JSValueHandle,
) {
  const { vm } = unit
  const args = carryIn(unit, message.args)
  if (message.ports !== undefined) {
    const at = args.getProp(String(message.ports.argument))
    if (vm.typeof(at) === 'object' && !at.isNull) {
      const id = vm.newNumber(call.id)
      const ports = vm.callFunction(unit.ports, vm.undefined, unit.bridge, id)
      vm.setProp(at, message.ports.field, ports)
      ports.dispose()
      id.dispose()
    }
    at.dispose()
  }
  const length = args.getProp('length').consume(handle => handle.toNumber())
  const list = Array.from({ length }, (_, at) => args.getProp(String(at)))
  args.dispose()
  try {
    return vm.callFunction(fn, vm.undefined, ...list)
  } finally {
    for (const each of list) each.dispose()
  }
}

function call(message: Extract<ToWorker, { type: 'call' }>): void {
  const unit = units.get(message.unit)
  if (unit === undefined) {
    const reason = 'this plugin is not evaluated in this thread'
    post({ type: 'settled', id: message.id, outcome: { kind: 'unavailable', reason } })
    return
  }
  if (unit.drain !== undefined) {
    post({ type: 'settled', id: message.id, outcome: { kind: 'closed' } })
    return
  }
  const fn = unit.functions.get(message.ref)
  if (fn === undefined) {
    const reason = 'this function is not in the evaluation that runs now'
    post({ type: 'settled', id: message.id, outcome: { kind: 'unavailable', reason } })
    return
  }
  const entry = fresh(message.id, message.deadline)
  unit.calls.set(entry.id, entry)
  owner.set(entry.id, unit)
  entry.timer = setTimeout(
    () => {
      entry.over = true
      settle(unit, entry, { kind: 'timed-out' })
    },
    Math.max(0, entry.deadline - now()),
  )
  let result: JSValueHandle
  try {
    result = within(unit, entry, () => invoke(unit, entry, message, fn))
  } catch (error) {
    threw(unit, entry, error)
    return
  }
  void unit.vm.resolvePromise(result).then(outcome => {
    result.dispose()
    if ('error' in outcome) {
      threw(unit, entry, outcome.error)
      return
    }
    if (entry.settled) {
      outcome.value.dispose()
      return
    }
    let carried: Carried | Failure
    try {
      carried = within(unit, entry, () => carryOut(unit, outcome.value))
    } catch (error) {
      threw(unit, entry, error)
      return
    } finally {
      outcome.value.dispose()
    }
    settle(
      unit,
      entry,
      'json' in carried ? { kind: 'answered', value: carried } : { kind: 'threw', ...carried },
    )
  })
}

function answer(message: Extract<ToWorker, { type: 'answer' }>): void {
  const unit = owner.get(message.id)
  const call = unit?.calls.get(message.id)
  const deferred = call?.waiting.get(message.seq)
  if (unit === undefined || call === undefined || deferred === undefined) return
  call.waiting.delete(message.seq)
  call.bytes += bytesOf(message.json)
  const { vm } = unit
  const spent = call.bytes > limits.bridgeBytes
  within(unit, call, () => {
    if (spent)
      deferred.reject(vm.newError(new RangeError('the bridge allowance of this call is spent')))
    else if (message.fault !== undefined) deferred.reject(vm.newError(new Error(message.fault)))
    else deferred.resolve(vm.newString(message.json))
  })
}

function unload(message: Extract<ToWorker, { type: 'unload' }>): void {
  const unit = units.get(message.unit)
  if (unit === undefined) {
    post({ type: 'unloaded', id: message.id })
    return
  }
  unit.drain = message.id
  if (unit.calls.size === 0) release(unit)
}

parentPort?.on('message', (message: ToWorker) => {
  if (message.type === 'load') void load(message)
  else if (message.type === 'call') call(message)
  else if (message.type === 'answer') answer(message)
  else unload(message)
})
post({ type: 'ready' })
