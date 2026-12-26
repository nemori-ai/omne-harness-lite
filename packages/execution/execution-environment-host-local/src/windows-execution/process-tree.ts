import { spawn } from 'node:child_process'
import { exited, spawnOptions, within, type ProcessTrees } from '../process-group.ts'

/** The tree is reached by the pid of its root; `taskkill` confirms nothing here. */
function kill(pid: number): boolean {
  spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
  return true
}

export const windowsTrees: ProcessTrees = {
  kill,
  spawn(spec) {
    const child = spawn(spec.executable, [...(spec.args ?? [])], spawnOptions(spec))
    const gone = exited(child)
    return {
      pid: child.pid,
      child,
      async reap(boundMs) {
        const { pid } = child
        if (pid === undefined) return 'gone'
        kill(pid)
        return (await within(gone, boundMs)) ? 'gone' : 'unconfirmed'
      },
    }
  },
}
