import { STOP_NOW_SIGNAL, StopRequests } from '../stop-requests.ts'
import { parsePublisherKeys } from '@omne-harness/assembly-cordis'
import { chmodSync, statSync } from 'node:fs'
import { stat, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_DRAIN_DEADLINE_MS,
  DEFAULT_READINESS_TIMEOUT_MS,
  DEFAULT_DEPENDENCY_DEADLINE_MS,
  DEFAULT_ROOT_DISPOSAL_DEADLINE_MS,
  DEFAULT_SHUTDOWN_DEADLINE_MS,
} from './operator-defaults.ts'
import { processSecretReader } from './secret-input.ts'
import { PathRefused, rolePaths } from './platform-paths.ts'
import { prepareSocketDirectory, releaseSocketDirectory } from '../control-path.ts'
import { writeStartOutcome, type OutcomeOf } from './start-outcome.ts'
import { localServeInputs } from './serve-local.ts'
import { shippedPrograms } from './shipped.ts'
import { runSetup } from './setup.ts'
import { watchProcessFalls } from '../process-fall.ts'
import { ownSlots } from '../slot-budget.ts'
import { slotStandings } from '../slot-standing.ts'
import { endStartBeat } from '../start-beat.ts'
import { unitActivity } from '../unit-activity.ts'
import type { DaemonOptions } from '../daemon.ts'
import { lineWriter, recordLineWriter, type S0Record } from '../record-writer.ts'
import type { RunServeOptions } from '../run.ts'

export class UsageError extends Error {}

export class NotSetUpError extends Error {}

export const BUNDLED_DISTRIBUTION = fileURLToPath(
  new URL('../../config/serve.distribution.json', import.meta.url),
)

const PUBLISHER_KEYS = fileURLToPath(new URL('../../config/publisher-keys.json', import.meta.url))

/** The public keys the release ships: a version directory signed with one of them is taken as the publisher's. */
async function publisherKeys(): Promise<string[]> {
  const shipped = parsePublisherKeys(
    JSON.stringify(await readJson('publisher keys', PUBLISHER_KEYS, true)),
  )
  if (!shipped.ok) throw new UsageError(`publisher-keys.json: ${shipped.reason}`)
  return shipped.keys
}

export const COMMON_OPTIONS = {
  distribution: { type: 'string' },
  operator: { type: 'string' },
  'readiness-timeout-ms': { type: 'string' },
  'shutdown-deadline-ms': { type: 'string' },
} as const

export const SERVE_OPTIONS = {
  ...COMMON_OPTIONS,
  'drain-deadline-ms': { type: 'string' },
  'root-disposal-deadline-ms': { type: 'string' },
  'dependency-deadline-ms': { type: 'string' },
  'state-root': { type: 'string' },
  'install-root': { type: 'string' },
  role: { type: 'string' },
  slot: { type: 'string' },
  'stop-on-stdin-close': { type: 'boolean' },
} as const

export type ServeRole = 'daemon' | 'storage' | 'worker'

const SERVE_ROLES: readonly ServeRole[] = ['daemon', 'storage', 'worker']

export function serveRoleOf(
  text: string | undefined,
  slotText: string | undefined,
): {
  role?: ServeRole
  slot?: number
} {
  if (text === undefined) {
    if (slotText !== undefined) throw new UsageError('--slot needs --role worker')
    return {}
  }
  if (!SERVE_ROLES.includes(text as ServeRole))
    throw new UsageError(`--role must be one of ${SERVE_ROLES.join(', ')}`)
  const role = text as ServeRole
  if (slotText === undefined) {
    if (role === 'worker') throw new UsageError('--role worker needs --slot')
    return { role }
  }
  if (role !== 'worker') throw new UsageError(`--role ${role} takes no --slot`)
  return { role, slot: positiveInt('slot', slotText) - 1 }
}

export type ServeValues = Readonly<{
  [
    K in
      | keyof typeof COMMON_OPTIONS
      | 'state-root'
      | 'install-root'
      | 'drain-deadline-ms'
      | 'root-disposal-deadline-ms'
      | 'dependency-deadline-ms'
      | 'role'
      | 'slot'
  ]?: string
}> &
  Readonly<{ 'stop-on-stdin-close'?: boolean }>

export function positiveInt(name: string, text: string | undefined): number {
  if (text === undefined) throw new UsageError(`missing --${name}`)
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new UsageError(`--${name} must be a positive integer`)
  }
  return value
}

export async function readJson(name: string, path: string | undefined, required: boolean) {
  if (path === undefined) {
    if (required) throw new UsageError(`missing --${name}`)
    return undefined
  }
  if (!isAbsolute(path)) throw new UsageError(`--${name} must be an absolute path`)
  try {
    return JSON.parse(await readFile(path, 'utf8')) as unknown
  } catch (error) {
    throw new UsageError(`--${name} cannot be read as JSON: ${(error as Error).message}`)
  }
}

async function stateRoot(path: string | undefined): Promise<string> {
  if (path === undefined) throw new UsageError('missing --state-root')
  if (!isAbsolute(path)) throw new UsageError('--state-root must be an absolute path')
  try {
    if ((await stat(path)).isDirectory()) return path
  } catch {}
  throw new UsageError('--state-root must be an existing directory')
}

export type ServeInputs = Readonly<{
  distribution: unknown
  operator?: unknown
  readinessTimeoutMs: number
  shutdownDeadlineMs: number
  drainDeadlineMs: number
  rootDisposalDeadlineMs: number
  dependencyDeadlineMs: number
  publisherKeys: readonly string[]
  stateRoot: string
  port?: number
  distributionFile?: string
  /** Absent: this process is the daemon of the state directory. */
  role?: ServeRole
  slot?: number
}>

/** Refuses a state root whose socket paths this process cannot use, and prepares their directory. */
function usablePaths(stateRoot: string, served: ReturnType<typeof serveRoleOf>): void {
  try {
    rolePaths({
      stateRoot,
      role: served.role ?? 'daemon',
      ...(served.slot === undefined ? {} : { slot: served.slot }),
    })
  } catch (error) {
    if (error instanceof PathRefused) throw new UsageError(error.message)
    throw error
  }
  try {
    prepareSocketDirectory(stateRoot)
  } catch (error) {
    throw new UsageError((error as Error).message)
  }
}

export async function serveInputs(values: ServeValues): Promise<ServeInputs> {
  const readinessText = values['readiness-timeout-ms']
  const deadlineText = values['shutdown-deadline-ms']
  const readinessTimeoutMs =
    readinessText === undefined
      ? DEFAULT_READINESS_TIMEOUT_MS
      : positiveInt('readiness-timeout-ms', readinessText)
  const shutdownDeadlineMs =
    deadlineText === undefined
      ? DEFAULT_SHUTDOWN_DEADLINE_MS
      : positiveInt('shutdown-deadline-ms', deadlineText)
  const distribution = await readJson(
    'distribution',
    values.distribution ?? BUNDLED_DISTRIBUTION,
    true,
  )
  const operator = await readJson('operator', values.operator, false)
  const givenRoot = values['state-root']
  const root = givenRoot === undefined ? undefined : await stateRoot(givenRoot)
  const local = localServeInputs({
    platform: process.platform,
    env: process.env,
    home: homedir(),
    needOperator: operator === undefined,
    needStateRoot: root === undefined,
    distribution,
    shutdownDeadlineMs,
    shipped: shippedPrograms(fileURLToPath(new URL('../../', import.meta.url))),
  })
  if (local.kind === 'not-set-up') throw new NotSetUpError(local.detail)
  if (local.kind === 'refused') throw new UsageError(local.message)
  const layer = operator ?? local.operator
  const resolvedRoot = root ?? local.stateRoot
  if (resolvedRoot === undefined) throw new UsageError('missing --state-root')
  const served = serveRoleOf(values.role, values.slot)
  usablePaths(resolvedRoot, served)
  return {
    distribution,
    distributionFile: values.distribution ?? BUNDLED_DISTRIBUTION,
    ...served,
    ...(layer === undefined ? {} : { operator: layer }),
    readinessTimeoutMs,
    shutdownDeadlineMs,
    drainDeadlineMs:
      values['drain-deadline-ms'] === undefined
        ? DEFAULT_DRAIN_DEADLINE_MS
        : positiveInt('drain-deadline-ms', values['drain-deadline-ms']),
    rootDisposalDeadlineMs:
      values['root-disposal-deadline-ms'] === undefined
        ? DEFAULT_ROOT_DISPOSAL_DEADLINE_MS
        : positiveInt('root-disposal-deadline-ms', values['root-disposal-deadline-ms']),
    dependencyDeadlineMs:
      values['dependency-deadline-ms'] === undefined
        ? DEFAULT_DEPENDENCY_DEADLINE_MS
        : positiveInt('dependency-deadline-ms', values['dependency-deadline-ms']),
    publisherKeys: await publisherKeys(),
    stateRoot: resolvedRoot,
    ...(local.kind === 'ready' && local.settings !== undefined
      ? { port: local.settings.port }
      : {}),
  }
}

export const recordWriter = recordLineWriter(process.stdout)
export const stderrWriter = lineWriter(process.stderr)

/** Runs one serve process until a signal, or the end of standard input when asked, stops it. */
export async function serveUntilStopped(
  inputs: ServeInputs,
  stopOnStdinClose: boolean,
  extra: Pick<RunServeOptions, 'time' | 'instance' | 'extraPlugins' | 'visibility'> &
    Pick<DaemonOptions, 'children'> = {},
): Promise<number> {
  const { port, distributionFile, ...rest } = inputs
  const outcome = (said: OutcomeOf) => {
    if (inputs.role === undefined)
      writeStartOutcome(inputs.stateRoot, {
        ...said,
        ...(port === undefined ? {} : { port }),
        ...(distributionFile === undefined ? {} : { distribution: distributionFile }),
      })
  }
  outcome({ outcome: 'starting' })
  const requests = new StopRequests()
  const keepAlive = setInterval(() => {}, 1 << 30)
  // A child of the daemon stops when the daemon says so, in its order; a terminal tells the whole group at once.
  const isLed = inputs.role !== undefined && process.connected
  const onSigint = () => {
    if (!isLed) requests.signalled('SIGINT')
  }
  const onSigterm = () => (isLed ? requests.begin('SIGTERM') : requests.signalled('SIGTERM'))
  const onStopNow = () => requests.now('asked again')
  const onParentGone = () => requests.now('parent gone')
  // The daemon's heartbeat: a stopped process does not answer it, so its holder can be replaced.
  const onMessage = (said: unknown) => {
    if (typeof said !== 'object' || said === null) return
    if (Reflect.get(said, 'control') === 'stop-now') return onStopNow()
    if (Reflect.get(said, 'control') !== 'ping') return
    slotStandings.heard(Reflect.get(said, 'slots'), Reflect.get(said, 'placement'))
    const budget = ownSlots.beat(Reflect.get(said, 'budget'))
    process.send?.({ control: 'pong', ...unitActivity.beat(), ...slotStandings.beat(), ...budget })
  }
  process.on('SIGINT', onSigint)
  process.on('SIGTERM', onSigterm)
  if (process.platform !== 'win32') process.on(STOP_NOW_SIGNAL, onStopNow)
  if (process.connected) {
    process.once('disconnect', onParentGone)
    process.on('message', onMessage)
  }
  if (stopOnStdinClose) {
    process.stdin.once('end', () => requests.begin('stdin closed'))
    process.stdin.once('close', () => requests.begin('stdin closed'))
    process.stdin.resume()
  }
  const announce = Object.assign(
    (record: S0Record) => {
      recordWriter(record)
      if (record.kind === 'startup-result') endStartBeat()
      if (record.kind === 'startup-result' && record['accepting'] === true) {
        outcome({ outcome: 'serving' })
        if (port !== undefined) stderrWriter(`serve: accepting on http://127.0.0.1:${port}`)
      } else if (record.kind === 'startup-result' && record['outcome'] !== 'ready')
        outcome({ outcome: 'failed', detail: String(record['reason'] ?? record['outcome'] ?? '') })
    },
    {
      writeRawLine: (line: string) => recordWriter.writeRawLine?.(line),
      flush: () => recordWriter.flush?.(),
    },
  )
  const unwatch = watchProcessFalls(inputs.stateRoot, { role: inputs.role, slot: inputs.slot })
  try {
    const common = {
      ...rest,
      ...(port === undefined ? {} : { port }),
      ...extra,
      stop: requests.stop,
      stopNow: requests.stopNow,
      controlStop: (reason: string) => requests.begin(reason),
      write: announce,
      stderr: stderrWriter,
    }
    const result =
      inputs.role === undefined
        ? await (await import('../daemon.ts')).runDaemon({ ...common, port: port ?? 8787 })
        : await (
            await import('../run.ts')
          ).runServe({
            ...common,
            ...(port === undefined ? {} : { port }),
          })
    outcome(
      result.exitCode === 0
        ? { outcome: 'stopped', exitCode: 0 }
        : { outcome: result.exitCode === 2 ? 'refused' : 'failed', exitCode: result.exitCode },
    )
    return result.exitCode
  } catch (error) {
    outcome({ outcome: 'failed', detail: error instanceof Error ? error.message : String(error) })
    throw error
  } finally {
    recordWriter.flush?.()
    unwatch()
    if (inputs.role === undefined) releaseSocketDirectory(inputs.stateRoot)
    clearInterval(keepAlive)
    process.off('SIGINT', onSigint)
    process.off('SIGTERM', onSigterm)
    process.off(STOP_NOW_SIGNAL, onStopNow)
    process.off('disconnect', onParentGone)
    process.off('message', onMessage)
    if (stopOnStdinClose) process.stdin.destroy()
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

export function setupCommand(argv: readonly string[]): Promise<number> {
  return runSetup(
    argv,
    {
      stdout: text => process.stdout.write(text),
      stderr: text => process.stderr.write(text),
    },
    {
      platform: process.platform,
      env: process.env,
      home: homedir(),
      cwd: process.cwd(),
      readSecret: processSecretReader(process.stdin, process.stderr),
      ...(process.platform === 'win32' ? {} : { chmod: chmodSync }),
      isFile,
    },
  )
}
