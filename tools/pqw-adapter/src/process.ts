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

/**
 * Stops the group of a child after `timeoutMs`. A group of its own does not hear the signals of this
 * terminal, so while the child runs they are passed on. Answers how to stop watching, and whether the
 * time ran out.
 */
function watch(child: ChildProcess, timeoutMs: number): () => boolean {
  let timedOut = false
  const stop = () => {
    try {
      if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
  }
  const timer = setTimeout(() => {
    timedOut = true
    stop()
  }, timeoutMs)
  const pass = (signal: NodeJS.Signals) => {
    stop()
    process.exit(128 + constants.signals[signal])
  }
  for (const signal of STOPS) process.once(signal, pass)
  return () => {
    clearTimeout(timer)
    for (const signal of STOPS) process.off(signal, pass)
    return timedOut
  }
}

export const spawnExecutor: Executor = ({ command, args, cwd, env, timeoutMs }) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: timeoutMs !== undefined,
      ...(env === undefined ? {} : { env: { ...process.env, ...env } }),
    })
    const watched = timeoutMs === undefined ? undefined : watch(child, timeoutMs)
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('error', reject)
    child.on('close', code =>
      resolve({ code, stdout, stderr, ...(watched?.() === true ? { timedOut: true } : {}) }),
    )
  })
