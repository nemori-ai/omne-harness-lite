import { spawn, type ChildProcess } from 'node:child_process'
import { constants } from 'node:os'

export interface Command {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly env?: Readonly<Record<string, string>>
  /** Past it the command and everything it started are stopped, and the outcome says so. */
  readonly timeoutMs?: number
}

export interface Outcome {
  readonly code: number | null
  readonly timedOut?: boolean
  readonly stdout: string
  readonly stderr: string
}

export type Executor = (command: Command) => Promise<Outcome>

const STOPS = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const

/** How long commands have to undo what they set up before they are stopped outright. */
const GRACE_MS = 10_000

class Stopped extends Error {}

function signalGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  try {
    if (child.pid !== undefined) process.kill(-child.pid, signal)
  } catch {
    child.kill(signal)
  }
}

// Each command leads a group of its own, so that whatever it started stops with it.
function start({ command, args, cwd, env, timeoutMs }: Command) {
  const child = spawn(command, args, {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
    ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
  })
  const outcome = new Promise<Outcome>((resolve, reject) => {
    let timedOut = false
    const expire = () => {
      timedOut = true
      signalGroup(child, 'SIGKILL')
    }
    const timer = timeoutMs === undefined ? undefined : setTimeout(expire, timeoutMs)
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr, ...(timedOut ? { timedOut } : {}) })
    })
  })
  return { child, outcome }
}

/** Runs commands until it is stopped; from then on every command, under way or new, is refused. */
class Runner {
  readonly #running = new Map<ChildProcess, Promise<Outcome>>()
  #stopped: Promise<never> | undefined

  readonly run: Executor = async command => {
    if (this.#stopped !== undefined) return this.#stopped
    const { child, outcome } = start(command)
    this.#running.set(child, outcome)
    try {
      const result = await outcome
      return await (this.#stopped ?? result)
    } finally {
      this.#running.delete(child)
    }
  }

  /** The refusal comes once every group is gone, so that undoing starts on a still tree. */
  stop(signal: NodeJS.Signals): void {
    if (this.#stopped !== undefined) return
    const groups = [...this.#running.keys()]
    const signalAll = (sent: NodeJS.Signals) => {
      for (const child of groups) signalGroup(child, sent)
    }
    signalAll(signal)
    const late = setTimeout(signalAll, GRACE_MS, 'SIGKILL')
    this.#stopped = Promise.allSettled(this.#running.values()).then(() => {
      clearTimeout(late)
      signalAll('SIGKILL')
      throw new Stopped(signal)
    })
    this.#stopped.catch(() => {})
  }
}

/** Runs `main`. A signal stops the commands it has under way, and the answer is then its exit code. */
export async function untilSignalled(main: (exec: Executor) => Promise<number>): Promise<number> {
  const runner = new Runner()
  let stoppedAs: number | undefined
  const stop = (signal: NodeJS.Signals) => {
    stoppedAs ??= 128 + constants.signals[signal]
    runner.stop(signal)
  }
  for (const signal of STOPS) process.on(signal, stop)
  try {
    const code = await main(runner.run)
    return stoppedAs ?? code
  } catch (error) {
    if (stoppedAs !== undefined && error instanceof Stopped) return stoppedAs
    throw error
  } finally {
    for (const signal of STOPS) process.off(signal, stop)
  }
}
