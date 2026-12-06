// A root process of a tree: starts one descendant, tells the test both pids, then either stays or exits.
import { spawn } from 'node:child_process'

const mode = process.argv[2]
const grand = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], {
  stdio: 'ignore',
})
process.stdout.write(`${JSON.stringify({ root: process.pid, grand: grand.pid })}\n`)
if (mode === 'exit') process.exit(0)
setInterval(() => undefined, 1000)
