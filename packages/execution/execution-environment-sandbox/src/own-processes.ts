import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Whether a process is this one, one it started, however far down, or the one that started it. */
export async function isOwnProcess(pid: number): Promise<boolean> {
  if (pid === process.pid || pid === process.ppid) return true
  const { stdout } = await run('/bin/ps', ['-axo', 'pid=,ppid='], { env: {} })
  const parents = new Map(
    [...stdout.matchAll(/^\s*(\d+)\s+(\d+)$/gmu)].map(([, child, parent]) => [
      Number(child),
      Number(parent),
    ]),
  )
  for (let at = parents.get(pid); at !== undefined && at > 1; at = parents.get(at))
    if (at === process.pid) return true
  return false
}
