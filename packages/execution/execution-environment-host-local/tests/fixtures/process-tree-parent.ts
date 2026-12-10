// The parent of a lifeline child: it holds the write end of fd 3 and reports the child's pid.
import { spawnTree } from '../../src/process-tree.ts'

const child = spawnTree({
  executable: process.execPath,
  args: [new URL('./process-tree-child.ts', import.meta.url).pathname],
  stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
})
process.stdout.write(`${String(child.pid)}\n`)
setInterval(() => undefined, 1000)
