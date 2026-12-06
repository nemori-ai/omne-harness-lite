import { pluginRows } from './types.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'
import { createServer, request, type Server } from 'node:http'
import { openControl, withStop, type ControlHandler } from './control-port.ts'
import { rolePaths } from './local/platform-paths.ts'
import { loadTree } from './plugin-tree.ts'
import { serveProfile } from './profile.ts'
import type { RunServeOptions, S0Record, ServeResult } from './run.ts'
import { openState } from './state-open.ts'
import { prepareTreeDirectory } from './startup-directory.ts'
import { stampState } from './state-stamp.ts'

export type DaemonOptions = RunServeOptions &
  Readonly<{
    port: number
    /** The files the children read to assemble the same rows as this daemon. */
    distributionPath: string
    operatorPath?: string
  }>

type ChildRole = 'storage' | 'worker'

type Child = Readonly<{
  role: ChildRole
  slot?: number
  process: ChildProcess
  shutdown: Promise<S0Record | undefined>
  exited: Promise<void>
}>

function startChild(
  input: Readonly<{
    role: ChildRole
    slot?: number
    args: readonly string[]
    forward: (record: S0Record) => void
    stderr: (line: string) => void
  }>,
): Readonly<{ child: Child; ready: Promise<boolean> }> {
  const entry = process.argv[1]
  if (entry === undefined) throw new Error('daemon: no entry script to start children with')
  const spawned = spawn(process.execPath, [entry, 'serve', ...input.args], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  let pending = ''
  let readySeen: (ready: boolean) => void = () => undefined
  const ready = new Promise<boolean>(resolve => {
    readySeen = resolve
  })
  let shutdownSeen: (record: S0Record | undefined) => void = () => undefined
  const shutdown = new Promise<S0Record | undefined>(resolve => {
    shutdownSeen = resolve
  })
  const exited = new Promise<void>(resolve => {
    spawned.once('exit', () => {
      readySeen(false)
      shutdownSeen(undefined)
      resolve()
    })
  })
  spawned.stdout?.setEncoding('utf8')
  spawned.stdout?.on('data', (bytes: string) => {
    pending += bytes
    const lines = pending.split('\n')
    pending = lines.pop() ?? ''
    for (const line of lines) {
      if (line === '') continue
      let record: S0Record
      try {
        record = JSON.parse(line) as S0Record
      } catch {
        input.stderr(`daemon: ${input.role} wrote a line that is not a record`)
        continue
      }
      if (record.kind === 'startup-result') {
        if (record['accepting'] === true) readySeen(true)
        else
          input.forward({
            kind: 'child-record',
            role: input.role,
            slot: input.slot ?? null,
            record,
          })
        continue
      }
      if (record.kind === 'shutdown-result') {
        shutdownSeen(record)
        continue
      }
      input.forward({ kind: 'child-record', role: input.role, slot: input.slot ?? null, record })
    }
  })
  spawned.stderr?.setEncoding('utf8')
  spawned.stderr?.on('data', (bytes: string) => input.stderr(`${input.role}: ${bytes.trimEnd()}`))
  spawned.once('error', () => readySeen(false))
  const child: Child = {
    role: input.role,
    ...(input.slot === undefined ? {} : { slot: input.slot }),
    process: spawned,
    shutdown,
    exited,
  }
  return { child, ready }
}

function childArgs(role: ChildRole, slot: number | undefined, options: DaemonOptions): string[] {
  return [
    '--role',
    role,
    ...(slot === undefined ? [] : ['--slot', String(slot)]),
    '--state-root',
    options.stateRoot,
    '--distribution',
    options.distributionPath,
    ...(options.operatorPath === undefined ? [] : ['--operator', options.operatorPath]),
    '--readiness-timeout-ms',
    String(options.readinessTimeoutMs),
    '--shutdown-deadline-ms',
    String(options.shutdownDeadlineMs),
  ]
}

/** Forwards what a client sends to the one worker, byte for byte, so both profiles answer alike. */
function forward(socketPath: string, daemon: Server, stderr: (line: string) => void): void {
  daemon.on('request', (incoming, outgoing) => {
    const forwarded = request(
      {
        socketPath,
        path: incoming.url ?? '/',
        method: incoming.method ?? 'GET',
        headers: incoming.headers,
      },
      answer => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(outgoing)
        answer.once('end', () => outgoing.end())
      },
    )
    forwarded.once('error', () => {
      stderr('daemon: the worker did not answer')
      if (!outgoing.headersSent) outgoing.writeHead(502)
      outgoing.end()
    })
    incoming.pipe(forwarded)
  })
}

type ChildSaid = Readonly<{
  control: number
  line?: Readonly<Record<string, unknown>>
  done?: true
}>

let asked = 0

/** Passes one control request to a child and relays every line of its reply. */
function askChild(child: Child): ControlHandler {
  return (asking, tell) =>
    new Promise<void>(resolve => {
      asked += 1
      const control = asked
      const settle = (): void => {
        child.process.off('message', onMessage)
        resolve()
      }
      const onMessage = (said: unknown): void => {
        if (typeof said !== 'object' || said === null) return
        const reply = said as ChildSaid
        if (reply.control !== control) return
        if (reply.line !== undefined) tell(reply.line)
        if (reply.done === true) settle()
      }
      child.process.on('message', onMessage)
      void child.exited.then(() => {
        tell({ kind: 'result', outcome: 'failed', detail: `the ${child.role} process ended` })
        settle()
      })
      if (!child.process.connected) return
      child.process.send({ control, request: asking })
    })
}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return Promise.race([
    promise,
    new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), ms)),
  ])
}

type Stopped = Readonly<{ kind: 'stop' }> | Readonly<{ kind: 'child-gone'; role: string }>

function untilStop(stop: AbortSignal, children: readonly Child[]): Promise<Stopped> {
  return new Promise(resolve => {
    let done = false
    const settle = (value: Stopped) => {
      if (done) return
      done = true
      resolve(value)
    }
    if (stop.aborted) settle({ kind: 'stop' })
    else stop.addEventListener('abort', () => settle({ kind: 'stop' }), { once: true })
    for (const child of children)
      void child.exited.then(() => settle({ kind: 'child-gone', role: child.role }))
  })
}

/** Starts the storage service and one worker, and answers clients through this process. */
export async function runDaemon(options: DaemonOptions): Promise<ServeResult> {
  const { stderr } = options
  // The daemon does not assemble rows; it only needs the tree to migrate the directory. The two
  // factory plugins are named here because the assembly makes them, not the release exports.
  const profile = serveProfile()
  const allowlist = [...profile.allowlist, 'executionHost', 'telemetry']
  const sockets = {
    storage: rolePaths({ stateRoot: options.stateRoot, role: 'storage' }).socket,
    worker: rolePaths({ stateRoot: options.stateRoot, role: 'worker', slot: 0 }).socket,
  }
  const result = (exitCode: ServeResult['exitCode'], accepting: boolean): ServeResult => ({
    exitCode,
    accepting,
    barrierCalls: 0,
    startedRows: [],
    appliedRows: [],
    implementations: { real: 0, 'contract-double': 0, 's0-double': 0 },
  })
  let tree
  try {
    tree = loadTree(options.distribution, options.operator, allowlist)
  } catch (error) {
    stderr(`daemon: ${error instanceof Error ? error.message : String(error)}`)
    return result(2, false)
  }
  const opened = await openState(options.stateRoot, tree.rows, line => stderr(`daemon: ${line}`))
  if (opened.kind === 'refused') {
    stderr(`daemon: ${opened.reason}`)
    return result(2, false)
  }
  const forwardRecord = (record: S0Record) => options.write(record)
  try {
    prepareTreeDirectory(pluginRows(tree.rows))
  } catch (error) {
    stderr(`daemon: ${error instanceof Error ? error.message : String(error)}`)
    opened.lock.release()
    return result(2, false)
  }
  const bound = options.readinessTimeoutMs
  const storage = startChild({
    role: 'storage',
    args: childArgs('storage', undefined, options),
    forward: forwardRecord,
    stderr,
  })
  if ((await withDeadline(storage.ready, bound)) !== true) {
    stderr('daemon: the storage service did not come up')
    storage.child.process.kill('SIGKILL')
    opened.lock.release()
    return result(3, false)
  }
  const worker = startChild({
    role: 'worker',
    slot: 1,
    args: childArgs('worker', 1, options),
    forward: forwardRecord,
    stderr,
  })
  if ((await withDeadline(worker.ready, bound)) !== true) {
    stderr('daemon: the worker did not come up')
    worker.child.process.kill('SIGKILL')
    storage.child.process.kill('SIGTERM')
    opened.lock.release()
    return result(3, false)
  }
  const daemon = createServer()
  forward(sockets.worker, daemon, stderr)
  await new Promise<void>((resolve, reject) => {
    daemon.once('error', reject)
    daemon.listen(options.port, '127.0.0.1', () => {
      daemon.off('error', reject)
      resolve()
    })
  })
  const control = await openControl(
    options.stateRoot,
    withStop(askChild(worker.child), reason => options.controlStop?.(reason)),
  ).catch((error: unknown) => {
    stderr(
      `daemon: the control port is not open: ${error instanceof Error ? error.message : String(error)}`,
    )
    return undefined
  })
  if (control !== undefined) options.write({ kind: 'control-port', open: true })
  stampState(options.stateRoot)
  options.write({
    kind: 'startup-result',
    profile: 'daemon',
    scope: 'serving',
    accepting: true,
    port: options.port,
    children: [
      { role: 'storage', accepting: true },
      { role: 'worker', slot: 1, accepting: true },
    ],
  })
  const stopped = await untilStop(options.stop, [storage.child, worker.child])
  await control?.close()
  await new Promise<void>(resolve => {
    daemon.close(() => resolve())
  })
  if (stopped.kind === 'child-gone') stderr(`daemon: the ${stopped.role} process ended`)
  worker.child.process.kill('SIGTERM')
  const workerStopped = await withDeadline(worker.child.exited, options.shutdownDeadlineMs)
  if (workerStopped === undefined) worker.child.process.kill('SIGKILL')
  const workerReport = await withDeadline(worker.child.shutdown, 0)
  storage.child.process.kill('SIGTERM')
  const storageStopped = await withDeadline(storage.child.exited, options.shutdownDeadlineMs)
  if (storageStopped === undefined) storage.child.process.kill('SIGKILL')
  const storageReport = await withDeadline(storage.child.shutdown, 0)
  rmSync(sockets.storage, { force: true })
  rmSync(sockets.worker, { force: true })
  opened.lock.release()
  const overall =
    workerReport !== undefined && storageReport !== undefined ? 'settled' : 'incomplete'
  options.write({
    kind: 'shutdown-result',
    overall,
    children: [
      {
        role: 'storage',
        overall: storageReport === undefined ? 'incomplete' : 'settled',
        ...(storageReport === undefined ? {} : { report: storageReport }),
      },
      {
        role: 'worker',
        slot: 1,
        overall: workerReport === undefined ? 'incomplete' : 'settled',
        ...(workerReport === undefined ? {} : { report: workerReport }),
      },
    ],
  })
  return result(stopped.kind === 'stop' && overall === 'settled' ? 0 : 3, true)
}
