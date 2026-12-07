import { pluginRows, type PluginRow } from './types.ts'
import { rmSync, writeFileSync } from 'node:fs'
import { availableParallelism, totalmem } from 'node:os'
import { join } from 'node:path'
import { createServer, type Server } from 'node:http'
import { openControl, withStop } from './control-port.ts'
import type { ChildFiles } from './daemon-children.ts'
import { Children, socketOf, stopAll, supervise } from './daemon-supervision.ts'
import { Front } from './daemon-front.ts'
import { Liveness } from './daemon-liveness.ts'
import { askChild, UNIT_TOPIC } from './parent-channel.ts'
import { loadTree } from './plugin-tree.ts'
import { serveProfile } from './profile.ts'
import type { RunServeOptions, ServeResult } from './run.ts'
import { openState } from './state-open.ts'
import { prepareTreeDirectory } from './startup-directory.ts'
import { stampState } from './state-stamp.ts'
import { WORKER_HEARTBEAT } from './local/operator-defaults.ts'
import { settledWorkers, type ChildName } from './workers.ts'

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

/** A worker that stops answering is killed: its socket may still take requests the stopped process never reads. */
function beatWorkers(
  children: Children,
  slots: readonly ChildName[],
  liveness: Liveness,
  stderr: (line: string) => void,
): ReturnType<typeof setInterval> {
  const heartbeat = setInterval(() => {
    for (const slot of slots) {
      const child = children.of(slot)
      if (child === undefined) continue
      if (liveness.silent(slot.slot as number)) {
        stderr(`daemon: worker ${String(slot.slot)} stopped answering; killing it`)
        child.process.kill('SIGKILL')
        continue
      }
      child.process.send?.({ control: 'ping' })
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

/** Starts the storage service and the workers, and answers clients through this process. */
export async function runDaemon(options: DaemonOptions): Promise<ServeResult> {
  const { stderr, stateRoot } = options
  const allowlist = [
    ...serveProfile().allowlist,
    ...Object.keys(options.extraPlugins ?? {}),
    'executionHost',
    'telemetry',
  ]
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
  const machine = { cores: availableParallelism(), memoryBytes: totalmem() }
  const { workers, distribution } = settledWorkers(options.distribution, machine)
  const files = assemblyFiles({ ...options, distribution })
  const storage: ChildName = { role: 'storage' }
  const slots: ChildName[] = Array.from({ length: workers }, (_, at) => ({
    role: 'worker',
    slot: at + 1,
  }))
  const names = [storage, ...slots]
  const liveness = new Liveness(WORKER_HEARTBEAT.unresponsiveMs, () =>
    /* wall-clock: observation-time -- when a worker last answered */ Date.now(),
  )
  const alive = (slot: number): boolean =>
    children.of({ role: 'worker', slot }) !== undefined && liveness.live(slot)
  const front = new Front({
    stateRoot,
    slots,
    live: alive,
    write: record => options.write(record),
    stderr,
    adopt: (slot, unit) => {
      const child = children.of({ role: 'worker', slot })
      if (child === undefined) return
      void askChild(child, UNIT_TOPIC)({ adopt: unit }, line => {
        if (typeof line['owner'] === 'string') front.heldBy(unit, line['owner'])
      })
    },
  })
  const children = new Children({
    stateRoot,
    readinessTimeoutMs: options.readinessTimeoutMs,
    shutdownDeadlineMs: options.shutdownDeadlineMs,
    files,
    forward: record => options.write(record),
    stderr,
    announce: (from, message) => front.announced(from, message),
    onAlive: from => {
      if (from.slot !== undefined) liveness.answered(from.slot)
    },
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
  for (const name of slots) liveness.ready(name.slot as number)
  const heartbeat = beatWorkers(children, slots, liveness, stderr)
  const door = await listenDoor(front, entryPortOf(pluginRows(tree.rows)) ?? options.port)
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
  const loop = await supervise(
    children,
    options.stop,
    options.write,
    slot => {
      liveness.fell(slot)
      front.fell(slot)
      front.reassign()
    },
    (name, accepting) => {
      if (accepting && name.slot !== undefined) liveness.ready(name.slot)
      front.reassign()
    },
  )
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
