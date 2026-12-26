import { type ChildProcess, spawn, type SpawnOptions, type StdioOptions } from 'node:child_process'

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

export const exited = (child: ChildProcess): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise(resolve => child.once('exit', () => resolve()))

export const within = (work: Promise<void>, boundMs: number): Promise<boolean> =>
  Promise.race([work.then(() => true), new Promise<false>(r => setTimeout(r, boundMs, false))])

export type ProcessTrees = Readonly<{
  /** Signals the tree of a process; false when there was none to signal. */
  kill(pid: number, signal: 'SIGTERM' | 'SIGKILL'): boolean
  /** Starts a process as the root of its own tree, so every descendant can be taken with it. */
  spawn(spec: TreeSpec): Tree
}>

export const spawnOptions = (spec: TreeSpec): SpawnOptions => ({
  ...(spec.cwd === undefined ? {} : { cwd: spec.cwd }),
  ...(spec.env === undefined ? {} : { env: spec.env }),
  stdio: spec.stdio ?? 'ignore',
})

/** POSIX: a tree is a process group, whose id is the pid of its root. */
export function killTree(pid: number, signal: 'SIGTERM' | 'SIGKILL'): boolean {
  try {
    return process.kill(-pid, signal)
  } catch {
    return false
  }
}

export const processGroups: ProcessTrees = {
  kill: killTree,
  spawn(spec) {
    const options = { ...spawnOptions(spec), detached: true }
    const child = spawn(spec.executable, [...(spec.args ?? [])], options)
    const gone = exited(child)
    return {
      pid: child.pid,
      child,
      async reap(boundMs) {
        const { pid } = child
        if (pid === undefined) return 'gone'
        if (killTree(pid, 'SIGTERM') && (await within(gone, boundMs))) return 'gone'
        killTree(pid, 'SIGKILL')
        return (await within(gone, boundMs)) ? 'gone' : 'unconfirmed'
      },
    }
  },
}
