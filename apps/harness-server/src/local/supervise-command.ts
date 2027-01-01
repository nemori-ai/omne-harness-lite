import { spawn, type ChildProcess } from 'node:child_process'
import { isAbsolute } from 'node:path'
import {
  beginSupervision,
  supervise,
  type SuperviseAction,
  type SuperviseConfig,
  type SuperviseEvent,
  type Supervision,
} from '@omne-harness/assembly'
import { monotonicClock, type Timer } from '../shutdown.ts'
import { superviseStopLimitOf, type StopDeadlines } from '../stop-limits.ts'
import { entryOfVersion } from './install-root.ts'
import { readVersions, tellVersions, type Told } from '@omne-harness/assembly-cordis'
import { rotatingLog } from './rotating-log.ts'
import { UsageError } from './serve-command.ts'
import { STOP_NOW_SIGNAL, StopRequests } from '../stop-requests.ts'
import { childEnv } from '../compile-cache.ts'

export const SUPERVISE_USAGE =
  'usage: supervise [--install-root <abs dir>] [--log-file <abs file>] [--fall-limit <n>] [--stable-ms <n>] [--backoff-base-ms <n>] [--backoff-max-ms <n>] [--stop-on-stdin-close] [serve options]'

const OWN = {
  '--fall-limit': 3,
  '--stable-ms': 30_000,
  '--backoff-base-ms': 500,
  '--backoff-max-ms': 5_000,
} as const
type Own = keyof typeof OWN
const STDIN_FLAG = '--stop-on-stdin-close'
const ROOT_FLAG = '--install-root'
const LOG_FLAG = '--log-file'
const ACCEPTING = /"kind":"startup-result".*"accepting":true/
const LINE_LIMIT = 1 << 20

type Plan = Readonly<{
  numbers: Record<Own, number>
  stopOnStdinClose: boolean
  serveArgs: readonly string[]
  installRoot?: string
  logFile?: string
}>

export function supervisePlan(argv: readonly string[]): Plan {
  const numbers: Record<Own, number> = { ...OWN }
  const serveArgs: string[] = []
  let stopOnStdinClose = false
  let installRoot: string | undefined
  let logFile: string | undefined
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] as string
    if (arg === STDIN_FLAG) stopOnStdinClose = true
    else if (arg === ROOT_FLAG) {
      installRoot = argv[(index += 1)]
      if (installRoot === undefined || !isAbsolute(installRoot))
        throw new UsageError(`${ROOT_FLAG} must be an absolute path`)
    } else if (arg === LOG_FLAG) {
      logFile = argv[(index += 1)]
      if (logFile === undefined || !isAbsolute(logFile))
        throw new UsageError(`${LOG_FLAG} must be an absolute path`)
    } else if (arg in OWN) {
      const value = Number(argv[(index += 1)])
      if (!Number.isInteger(value) || value <= 0)
        throw new UsageError(`${arg} must be a positive integer`)
      numbers[arg as Own] = value
    } else serveArgs.push(arg)
  }
  return {
    numbers,
    stopOnStdinClose,
    serveArgs,
    ...(installRoot === undefined ? {} : { installRoot }),
    ...(logFile === undefined ? {} : { logFile }),
  }
}

type Io = Readonly<{
  start: (serveArgs: readonly string[], version: string | undefined) => ChildProcess
  versions?: Readonly<{
    current: () => string
    tell: (started: string, kind: 'settled' | 'fell-to-limit') => Told
  }>
  stdout: (chunk: string) => void
  stderr: (line: string) => void
  onStop: (stop: (reason: string) => void, now: () => void) => () => void
}>

const leftAs = (code: number | null, signal: string | null): string =>
  code === null ? `(killed by ${signal ?? 'a signal'})` : `with ${String(code)}`

const STOP_FLAGS = {
  '--shutdown-deadline-ms': 'shutdownDeadlineMs',
  '--drain-deadline-ms': 'drainDeadlineMs',
  '--root-disposal-deadline-ms': 'rootDisposalDeadlineMs',
} as const satisfies Readonly<Record<string, keyof StopDeadlines>>

/** The deadlines serve was given for its stop, so one that hangs is killed after them. */
function stopDeadlinesOf(args: readonly string[]): StopDeadlines {
  const given = args.flatMap((arg, index) => {
    const [flag = '', joined] = arg.split('=', 2)
    if (!Object.hasOwn(STOP_FLAGS, flag)) return []
    const value = Number(joined ?? args[index + 1])
    return Number.isSafeInteger(value) && value > 0
      ? [[STOP_FLAGS[flag as keyof typeof STOP_FLAGS], value] as const]
      : []
  })
  return Object.fromEntries(given)
}

type Verdict = Readonly<{ line: string; replaced: boolean }>

function lineSeen(test: RegExp, limit: number): (chunk: string) => boolean {
  let line = ''
  let dropping = false
  const take = (part: string): void => {
    if (dropping) return
    dropping = line.length + part.length > limit
    line = dropping ? '' : line + part
  }
  return chunk => {
    const [first = '', ...rest] = chunk.split('\n')
    take(first)
    return rest.some(next => {
      const passed = test.test(line)
      line = ''
      dropping = false
      take(next)
      return passed
    })
  }
}

/** The supervisor's side of the pointer: the version it started last, and what the pointer says once that one left. */
function pointerTalk(io: Io, say: (line: string) => void) {
  let version: string | undefined
  const tell = (kind: 'settled' | 'fell-to-limit'): Told | undefined => {
    if (version === undefined) return undefined
    try {
      return io.versions?.tell(version, kind)
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error)
      say(`the pointer was not read or written: ${why}`)
      return undefined
    }
  }
  return {
    next: (): string | undefined => (version = io.versions?.current()),
    settled(): void {
      if (tell('settled')?.outcome === 'moved')
        say(`version ${String(version)} settled; it is the one to go back to`)
    },
    /** A version the pointer no longer names is not the one whose configuration matters. */
    misconfigured(left: string): Verdict {
      const fell = `serve left ${left}: a configuration error`
      let named = version
      try {
        named = io.versions?.current()
      } catch {
        named = version
      }
      if (named === version) return { line: `${fell}; it is not started again`, replaced: false }
      return { line: `${fell}; the pointer names version ${String(named)} by now`, replaced: true }
    },
    atLimit(left: string, limit: number): Verdict {
      const times = `${String(limit)} times in a row before it settled`
      if (version === undefined)
        return { line: `serve left ${left}, ${times}; it is not started again`, replaced: false }
      const told = tell('fell-to-limit')
      const fell = `version ${version} left ${left}, ${times}`
      const to = told?.pointer?.current
      if (to === undefined || told?.outcome === 'no-fallback') {
        const line = `${fell}; there is no earlier version to go back to; it is not started again`
        return { line, replaced: false }
      }
      if (told?.outcome !== 'rolled-back')
        return { line: `${fell}; the pointer names version ${to} by now`, replaced: true }
      io.stdout(`${JSON.stringify({ kind: 'version-fallback', from: version, to })}\n`)
      return { line: `${fell}; going back to version ${to}`, replaced: true }
    },
  }
}

/** Keeps one `serve` up by the rules of the assembly's supervision; resolves with the code to end with. */
export function runSupervisor(plan: Plan, io: Io): Promise<number> {
  const config: SuperviseConfig = {
    fallLimit: plan.numbers['--fall-limit'],
    backoffBaseMs: plan.numbers['--backoff-base-ms'],
    backoffMaxMs: plan.numbers['--backoff-max-ms'],
  }
  return new Promise(resolve => {
    let state: Supervision = beginSupervision().state
    let child: ChildProcess | undefined
    let wait: Timer | undefined
    let settle: Timer | undefined
    let stopGrace: Timer | undefined
    let left = 'with 0'
    let replaced = false
    const say = (line: string) => io.stderr(`supervise: ${line}`)
    const pointer = pointerTalk(io, say)

    const dispatch = (event: SuperviseEvent): void => {
      const step = supervise(state, event, config)
      state = step.state
      for (const action of step.actions) act(action)
      if (replaced) {
        replaced = false
        return dispatch({ kind: 'replaced' })
      }
      if (state.kind !== 'held' && state.kind !== 'stopped') return
      offStop()
      resolve(state.code ?? (state.kind === 'held' ? 1 : 0))
    }
    const startChild = (): void => {
      let started: ChildProcess
      let version: string | undefined
      try {
        version = pointer.next()
        started = io.start(plan.serveArgs, version)
      } catch (error) {
        say(`${error instanceof Error ? error.message : String(error)}; serve is not started`)
        offStop()
        return resolve(2)
      }
      child = started
      say(
        `started serve, process ${String(started.pid)}${version === undefined ? '' : `, version ${version}`}`,
      )
      const accepting = lineSeen(ACCEPTING, LINE_LIMIT)
      started.stdout?.setEncoding('utf8').on('data', (chunk: string) => {
        io.stdout(chunk)
        if (settle !== undefined || child !== started) return
        if (!accepting(chunk)) return
        const timer = monotonicClock.after(plan.numbers['--stable-ms'])
        settle = timer
        void timer.promise.then(() => {
          if (settle !== timer) return
          pointer.settled()
          dispatch({ kind: 'settled' })
        })
      })
      started.once('exit', (code, signal) => {
        settle?.cancel()
        settle = undefined
        stopGrace?.cancel()
        stopGrace = undefined
        child = undefined
        left = leftAs(code, signal)
        dispatch({ kind: 'exited', code })
      })
    }
    // The child was started to stop when its standard input closes: the one way that works on every platform.
    const stopServe = (): void => {
      const stopped = child
      stopped?.stdin?.end()
      if (stopped === undefined) return
      stopGrace?.cancel()
      const grace = superviseStopLimitOf(stopDeadlinesOf(plan.serveArgs))
      const timer = monotonicClock.after(grace)
      stopGrace = timer
      void timer.promise.then(() => {
        if (stopGrace !== timer || child !== stopped) return
        say(`serve did not leave within ${String(grace)} ms of the stop; it is killed`)
        stopped.kill('SIGKILL')
      })
    }
    const act = (action: SuperviseAction): void => {
      switch (action.kind) {
        case 'start':
          return startChild()
        case 'wait': {
          say(`serve left ${left}; starting it again in ${String(action.ms)} ms`)
          const timer = monotonicClock.after(action.ms)
          wait = timer
          void timer.promise.then(() => wait === timer && dispatch({ kind: 'waited' }))
          return
        }
        case 'cancel-wait':
          wait?.cancel()
          wait = undefined
          return
        case 'stop-child':
          return stopServe()
        case 'give-up': {
          const verdict =
            action.reason === 'configuration'
              ? pointer.misconfigured(left)
              : pointer.atLimit(left, config.fallLimit)
          replaced = verdict.replaced
          return say(verdict.line)
        }
      }
    }
    const offStop = io.onStop(
      reason => {
        say(`stop requested: ${reason}`)
        dispatch({ kind: 'stop' })
      },
      () => {
        if (child === undefined || process.platform === 'win32') return
        say('stop requested again: serve does not wait for the calls in flight')
        child.kill(STOP_NOW_SIGNAL)
      },
    )
    startChild()
  })
}

/** `harness-server supervise`: a small parent that starts `serve` and starts it again by its exit code. */
export async function superviseCommand(argv: readonly string[], bin: string): Promise<number> {
  const plan = supervisePlan(argv)
  const root = plan.installRoot
  const current = (): string => {
    const named = readVersions(root as string).pointer?.current
    if (named === undefined) throw new Error(`no version is switched to under ${String(root)}`)
    return named
  }
  if (root !== undefined)
    try {
      current()
    } catch (error) {
      throw new UsageError((error as Error).message)
    }
  const log = plan.logFile === undefined ? undefined : rotatingLog(plan.logFile)
  const keepAlive = setInterval(() => {}, 1 << 30)
  try {
    return await runSupervisor(plan, {
      start: (serveArgs, version) => {
        const versioned = root !== undefined && version !== undefined
        const entry = versioned ? entryOfVersion(root, version) : bin
        const own = versioned ? [ROOT_FLAG, root, STDIN_FLAG] : [STDIN_FLAG]
        const child = spawn(process.execPath, [entry, 'serve', ...serveArgs, ...own], {
          stdio: ['pipe', 'pipe', log === undefined ? 'inherit' : 'pipe'],
          env: childEnv(),
        })
        child.stderr?.setEncoding('utf8').on('data', (chunk: string) => log?.write(chunk))
        return child
      },
      ...(root === undefined
        ? {}
        : { versions: { current, tell: (started, kind) => tellVersions(root, started, kind) } }),
      stdout: chunk => (log === undefined ? void process.stdout.write(chunk) : log.write(chunk)),
      stderr: line =>
        log === undefined ? void process.stderr.write(`${line}\n`) : log.write(`${line}\n`),
      onStop(stop, now) {
        const requests = new StopRequests({ stop, stopNow: now })
        const onSigint = () => requests.signalled('SIGINT')
        const onSigterm = () => requests.signalled('SIGTERM')
        const onStdin = () => requests.begin('stdin closed')
        process.on('SIGINT', onSigint)
        process.on('SIGTERM', onSigterm)
        if (plan.stopOnStdinClose)
          process.stdin.once('end', onStdin).once('close', onStdin).resume()
        return () => {
          process.off('SIGINT', onSigint)
          process.off('SIGTERM', onSigterm)
          if (plan.stopOnStdinClose) process.stdin.destroy()
        }
      },
    })
  } finally {
    clearInterval(keepAlive)
  }
}
