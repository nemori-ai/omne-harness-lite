import { spawn, type ChildProcess } from 'node:child_process'
import type { S0Record } from './run.ts'
import { labelOf, type ChildName } from './workers.ts'
import { envOfChild } from './child-env.ts'
import { tellChild } from './parent-channel.ts'
import { STOP_WORD } from './stop-requests.ts'

export type ChildRole = ChildName['role']

/** One process the daemon started. Slots are numbered from one, as on the command line. */
export type Child = ChildName &
  Readonly<{
    pid: number
    process: ChildProcess
    shutdown: Promise<S0Record | undefined>
    exited: Promise<void>
  }>

export type ChildFiles = Readonly<{ distribution: string; operator?: string }>

export type ChildSetting = Readonly<{
  stateRoot: string
  readinessTimeoutMs: number
  shutdownDeadlineMs: number
  drainDeadlineMs?: number
  rootDisposalDeadlineMs?: number
  dependencyDeadlineMs?: number
  files: ChildFiles
  env?: NodeJS.ProcessEnv
  forward: (record: S0Record) => void
  forwardLine?: (rawJsonLine: string) => void
  stderr: (line: string) => void
  /** What a child announces about itself, by the child it came from. */
  announce?: (from: ChildName, message: Readonly<Record<string, unknown>>) => void
  /** A child started or sent anything: a message, a record, an answer to the heartbeat. */
  onAlive?: (from: ChildName) => void
  onBeat?: (from: ChildName, said: unknown) => void
}>

export function profilingArgs(execArgv: readonly string[] = process.execArgv): string[] {
  const args: string[] = []
  for (let index = 0; index < execArgv.length; index += 1) {
    const arg = execArgv[index]
    if (arg === undefined || !arg.startsWith('--cpu-prof')) continue
    args.push(arg)
    if (arg === '--cpu-prof' || arg.includes('=')) continue
    const value = execArgv[index + 1]
    if (value !== undefined && !value.startsWith('--')) {
      args.push(value)
      index += 1
    }
  }
  return args
}

function argsOf(name: ChildName, setting: ChildSetting): string[] {
  return [
    '--role',
    name.role,
    ...(name.slot === undefined ? [] : ['--slot', String(name.slot)]),
    '--state-root',
    setting.stateRoot,
    '--distribution',
    setting.files.distribution,
    ...(setting.files.operator === undefined ? [] : ['--operator', setting.files.operator]),
    '--readiness-timeout-ms',
    String(setting.readinessTimeoutMs),
    '--shutdown-deadline-ms',
    String(setting.shutdownDeadlineMs),
    ...(setting.drainDeadlineMs === undefined
      ? []
      : ['--drain-deadline-ms', String(setting.drainDeadlineMs)]),
    ...(setting.rootDisposalDeadlineMs === undefined
      ? []
      : ['--root-disposal-deadline-ms', String(setting.rootDisposalDeadlineMs)]),
    ...(setting.dependencyDeadlineMs === undefined
      ? []
      : ['--dependency-deadline-ms', String(setting.dependencyDeadlineMs)]),
  ]
}

const isForward = (line: string): boolean =>
  line.startsWith('{"') && !line.includes('"startup-result"') && !line.includes('"shutdown-result"')

const isTrustedTelemetry = (line: string): boolean =>
  line.startsWith('{"kind":"telemetry"') && line.endsWith('}') && !line.includes('\r')

function eachRecord(
  stream: NodeJS.ReadableStream | null,
  garbage: () => void,
  given: (record: S0Record, rawLine: string) => void,
): void {
  let pending = ''
  stream?.setEncoding('utf8')
  stream?.on('data', (bytes: string) => {
    pending += bytes
    let start = 0
    for (let nl = pending.indexOf('\n', start); nl !== -1; nl = pending.indexOf('\n', start)) {
      const line = pending.slice(start, nl)
      start = nl + 1
      if (line === '') continue
      if (isForward(line)) {
        if (!isTrustedTelemetry(line)) {
          try {
            JSON.parse(line)
          } catch {
            garbage()
            continue
          }
        }
        given({ kind: 'forwarded' }, line)
        continue
      }
      let record: S0Record
      try {
        record = JSON.parse(line) as S0Record
      } catch {
        garbage()
        continue
      }
      given(record, line)
    }
    pending = start === 0 ? pending : pending.slice(start)
  })
}

function onSaid(name: ChildName, setting: ChildSetting): (said: unknown) => void {
  return said => {
    if (typeof said !== 'object' || said === null) return
    setting.onAlive?.(name)
    if (!('control' in said)) return setting.announce?.(name, said as Record<string, unknown>)
    if (said.control === 'pong') setting.onBeat?.(name, said)
  }
}

function spawnChild(name: ChildName, setting: ChildSetting, entry: string) {
  return spawn(process.execPath, [...profilingArgs(), entry, 'serve', ...argsOf(name, setting)], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: envOfChild(name.role, setting.env),
  })
}

/** Starts one child and sorts what it writes: its start and its shutdown are the daemon's to merge. */
export function startChild(
  name: ChildName,
  setting: ChildSetting,
): Readonly<{ child: Child; ready: Promise<boolean> }> {
  const entry = process.argv[1]
  if (entry === undefined) throw new Error('daemon: no entry script to start children with')
  const spawned = spawnChild(name, setting, entry)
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
  const told = (): void =>
    setting.stderr(`daemon: ${labelOf(name)} wrote a line that is not a record`)
  const childEnvelopePrefix = `{"kind":"child-record","role":${JSON.stringify(name.role)},"slot":${name.slot === undefined ? 'null' : String(name.slot)},"record":`
  eachRecord(spawned.stdout, told, (record, rawLine) => {
    setting.onAlive?.(name)
    if (record.kind === 'startup-result' && record['accepting'] === true) readySeen(true)
    else if (record.kind === 'shutdown-result') shutdownSeen(record)
    else if (setting.forwardLine !== undefined)
      setting.forwardLine(`${childEnvelopePrefix}${rawLine}}\n`)
    else
      setting.forward({
        kind: 'child-record',
        role: name.role,
        slot: name.slot ?? null,
        record: record.kind === 'forwarded' ? (JSON.parse(rawLine) as S0Record) : record,
      })
  })
  spawned.stderr?.setEncoding('utf8')
  spawned.stderr?.on('data', (bytes: string) =>
    setting.stderr(`${labelOf(name)}: ${bytes.trimEnd()}`),
  )
  spawned.once('error', () => readySeen(false))
  spawned.on('message', onSaid(name, setting))
  setting.onAlive?.(name)
  return {
    child: { ...name, pid: spawned.pid ?? 0, process: spawned, shutdown, exited },
    ready,
  }
}

export function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), ms)
    }),
  ])
}

export type ChildEnd = Readonly<{ overall: 'settled' | 'incomplete'; report?: S0Record }>

/** The stop is asked for again: from then on a child has `limitMs`, whatever it was given before. */
export type Sooner = Readonly<{ stopNow: AbortSignal; limitMs: number }>

async function leaves(child: Child, deadlineMs: number, sooner?: Sooner): Promise<boolean> {
  const exited = child.exited.then(() => true)
  const waits = withDeadline(exited, deadlineMs)
  if (sooner === undefined) return (await waits) === true
  const { stopNow, limitMs } = sooner
  const again = Promise.withResolvers<'again'>()
  const asked = () => again.resolve('again')
  if (stopNow.aborted) asked()
  else stopNow.addEventListener('abort', asked, { once: true })
  const first = await Promise.race([waits, again.promise])
  stopNow.removeEventListener('abort', asked)
  return (first === 'again' ? await withDeadline(exited, limitMs) : first) === true
}

/** Asks one child to stop and waits for it; past the deadline it is killed. */
export async function stopChild(
  child: Child,
  deadlineMs: number,
  sooner?: Sooner,
): Promise<ChildEnd> {
  const gone =
    typeof child.process.exitCode === 'number' || typeof child.process.signalCode === 'string'
  if (!gone) {
    if (child.role === 'storage' && child.process.connected)
      tellChild(child.process, { control: STOP_WORD })
    else child.process.kill('SIGTERM')
    if (!(await leaves(child, deadlineMs, sooner))) {
      child.process.kill('SIGKILL')
      await child.exited
    }
  }
  const report = await withDeadline(child.shutdown, 0)
  if (report === undefined) return { overall: 'incomplete' }
  return { overall: report['overall'] === 'settled' ? 'settled' : 'incomplete', report }
}
