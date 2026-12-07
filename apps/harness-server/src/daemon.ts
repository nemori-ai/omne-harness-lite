import { pluginRows } from './types.ts'
import { spawn, type ChildProcess } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { openControl, withStop } from './control-port.ts'
import type { ChildFiles } from './daemon-children.ts'
import { Children, socketOf, stopAll, supervise } from './daemon-supervision.ts'
import { Front } from './daemon-front.ts'
import { askChild } from './parent-channel.ts'
import { loadTree } from './plugin-tree.ts'
import { serveProfile } from './profile.ts'
import type { RunServeOptions, ServeResult } from './run.ts'
import { openState } from './state-open.ts'
import { prepareTreeDirectory } from './startup-directory.ts'
import { stampState } from './state-stamp.ts'
import { WORKER_HEARTBEAT } from './local/operator-defaults.ts'
import { labelOf, workersOf, type ChildName } from './workers.ts'

type Line = Readonly<Record<string, unknown>>

/** Asks the storage service, or one worker by its slot (the first when none is named). */
export type AskChild = (
  role: 'storage' | 'worker',
  topic: string,
  asking: unknown,
  slot?: number,
) => Promise<Line[]>

export type DaemonOptions = RunServeOptions &
  Readonly<{
    port: number
    /** Called once every child accepts, with the way to ask them and how many workers there are. */
    children?: (ask: AskChild, workers: number) => void
  }>

/** What the children assemble: the distribution and operator layer this daemon was given, as files. */
function assemblyFiles(options: DaemonOptions): ChildFiles {
  const distribution = join(options.stateRoot, 'daemon-distribution.json')
  writeFileSync(distribution, JSON.stringify(options.distribution), { mode: 0o600 })
  if (options.operator === undefined) return { distribution }
  const operator = join(options.stateRoot, 'daemon-operator.json')
  writeFileSync(operator, JSON.stringify(options.operator), { mode: 0o600 })
  return { distribution, operator }
}

function workerAnswers(
  children: Children,
  lastAlive: ReadonlyMap<string, number>,
  slot: number,
): boolean {
  if (children.of({ role: 'worker', slot }) === undefined) return false
  const answered = lastAlive.get(labelOf({ role: 'worker', slot }))
  if (answered === undefined) return true
  const silence = /* wall-clock: observation-time -- how long a child stays silent */ Date.now() - answered
  return silence < WORKER_HEARTBEAT.unresponsiveMs
}

/** Starts the storage service and the workers, and answers clients through this process. */
export async function runDaemon(options: DaemonOptions): Promise<ServeResult> {
  const { stderr, stateRoot } = options
  const allowlist = [
    ...serveProfile().allowlist,
    ...Object.keys(options.extraPlugins ?? {}),
    'executionHost',
    'telemetry',
  ]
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
  const opened = await openState(stateRoot, tree.rows, line => stderr(`daemon: ${line}`))
  if (opened.kind === 'refused') {
    stderr(`daemon: ${opened.reason}`)
    return result(2, false)
  }
  try {
    prepareTreeDirectory(pluginRows(tree.rows))
  } catch (error) {
    stderr(`daemon: ${error instanceof Error ? error.message : String(error)}`)
    opened.lock.release()
    return result(2, false)
  }
  const files = assemblyFiles(options)
  const workers = workersOf(options.distribution)
  const storage: ChildName = { role: 'storage' }
  const slots: ChildName[] = Array.from({ length: workers }, (_, at) => ({
    role: 'worker',
    slot: at + 1,
  }))
  const names = [storage, ...slots]
  const lastAlive = new Map<string, number>()
  const alive = (slot: number): boolean => workerAnswers(children, lastAlive, slot)
  const front = new Front({
    stateRoot,
    slots,
    live: alive,
    write: record => options.write(record),
    stderr,
  })
  const children = new Children({
    stateRoot,
    readinessTimeoutMs: options.readinessTimeoutMs,
    shutdownDeadlineMs: options.shutdownDeadlineMs,
    files,
    forward: record => options.write(record),
    stderr,
    announce: (from, message) => front.announced(from, message),
    onAlive: from => lastAlive.set(labelOf(from), /* wall-clock: observation-time -- last answer */ Date.now()),
  })
  const giveUp = (what: string): ServeResult => {
    stderr(`daemon: ${what} did not come up`)
    children.kill()
    opened.lock.release()
    return result(3, false)
  }
  if ((await children.start(storage)) === undefined) return giveUp('the storage service')
  const up = await Promise.all(slots.map(slot => children.start(slot)))
  if (up.includes(undefined)) return giveUp('a worker')
  // A worker that stops answering is killed: its socket may still take requests the stopped process never reads.
  const heartbeat = setInterval(() => {
    for (const slot of slots) {
      const child = children.of(slot)
      if (child === undefined) continue
      if (!alive(slot.slot as number)) {
        stderr(`daemon: worker ${String(slot.slot)} stopped answering; killing it`)
        child.process.kill('SIGKILL')
        continue
      }
      child.process.send?.({ control: 'ping' })
    }
  }, WORKER_HEARTBEAT.everyMs)
  heartbeat.unref?.()
  const door = createServer()
  front.serve(door)
  await new Promise<void>((resolve, reject) => {
    door.once('error', reject)
    door.listen(options.port, '127.0.0.1', () => {
      door.off('error', reject)
      resolve()
    })
  })
  const ask: AskChild = async (role, topic, asking, slot) => {
    const child = children.of(role === 'storage' ? storage : { role, slot: slot ?? 1 })
    const lines: Line[] = []
    if (child !== undefined) await askChild(child, topic)(asking, line => lines.push(line))
    return lines
  }
  const control = await openControl(
    stateRoot,
    withStop(
      async (asking, tell) => {
        for (const line of await ask('worker', 'control', asking)) tell(line)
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
    port: options.port,
    workers,
    children: names.map(name => ({ ...name, accepting: true, pid: children.of(name)?.pid ?? 0 })),
  })
  const loop = await supervise(children, options.stop, options.write, slot => front.fell(slot))
  clearInterval(heartbeat)
  await control?.close()
  await new Promise<void>(resolve => {
    door.close(() => resolve())
  })
  if (loop !== undefined) options.write(loop)
  const ended = await stopAll(children, names, options.shutdownDeadlineMs)
  rmSync(files.distribution, { force: true })
  if (files.operator !== undefined) rmSync(files.operator, { force: true })
  for (const name of names) rmSync(socketOf(stateRoot, name), { force: true })
  opened.lock.release()
  const settled = ended.every(each => each.overall === 'settled')
  options.write({
    kind: 'shutdown-result',
    overall: settled ? 'settled' : 'incomplete',
    children: ended,
  })
  return result(loop === undefined && settled ? 0 : 3, true)
}
