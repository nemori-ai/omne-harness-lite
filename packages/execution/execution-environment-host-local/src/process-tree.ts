import { type ChildProcess, spawn, type StdioOptions } from 'node:child_process'
import type { Readable } from 'node:stream'

export type TreeSpec = Readonly<{
  executable: string
  args?: readonly string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  stdio?: StdioOptions
}>

export type ReapOutcome = 'gone' | 'unconfirmed'

export type Tree = Readonly<{
  pid: number | undefined
  child: ChildProcess
  /** Asks the whole tree to stop, then takes it; each phase is bounded by `boundMs`. */
  reap(boundMs: number): Promise<ReapOutcome>
}>

const exited = (child: ChildProcess): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise(resolve => child.once('exit', () => resolve()))

const within = (work: Promise<void>, boundMs: number): Promise<boolean> =>
  Promise.race([work.then(() => true), new Promise<false>(r => setTimeout(r, boundMs, false))])

/** Signals `pid`'s tree: the process group on Unix, `taskkill /T` on Windows (which confirms nothing here). */
export function killTree(pid: number, signal: 'SIGTERM' | 'SIGKILL'): boolean {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    return true
  }
  try {
    return process.kill(-pid, signal)
  } catch {
    return false
  }
}

/** Starts `spec` as the root of its own tree, so every descendant can be taken with it. */
export function spawnTree(spec: TreeSpec): Tree {
  const child = spawn(spec.executable, [...(spec.args ?? [])], {
    ...(spec.cwd === undefined ? {} : { cwd: spec.cwd }),
    ...(spec.env === undefined ? {} : { env: spec.env }),
    stdio: spec.stdio ?? 'ignore',
    // POSIX: a process group of its own, whose id is the root's pid. Windows: the tree is reached by pid.
    detached: process.platform !== 'win32',
  })
  const gone = exited(child)
  return {
    pid: child.pid,
    child,
    async reap(boundMs: number): Promise<ReapOutcome> {
      const pid = child.pid
      if (pid === undefined) return 'gone'
      if (process.platform === 'win32') {
        killTree(pid, 'SIGKILL')
        return (await within(gone, boundMs)) ? 'gone' : 'unconfirmed'
      }
      const group = () => killTree(pid, 'SIGTERM')
      if (group() && (await within(gone, boundMs))) return 'gone'
      killTree(pid, 'SIGKILL')
      return (await within(gone, boundMs)) ? 'gone' : 'unconfirmed'
    },
  }
}

/** In a child: calls `lost` once when the source ends or fails, which is its parent's death on this pipe. */
export function watchLifeline(source: Readable, lost: () => void): () => void {
  let spent = false
  const fire = () => {
    if (spent) return
    spent = true
    lost()
  }
  source.on('end', fire)
  source.on('close', fire)
  source.on('error', fire)
  return () => {
    spent = true
    source.off('end', fire)
    source.off('close', fire)
    source.off('error', fire)
  }
}
