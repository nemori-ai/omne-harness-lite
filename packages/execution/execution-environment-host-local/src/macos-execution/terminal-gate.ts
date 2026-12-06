import { Socket } from 'node:net'
import { nodePtyFork } from '../pty.ts'
import { runTerminalGate } from './terminal-gate-run.ts'

runTerminalGate({
  control: new Socket({ fd: 3, readable: true, writable: false }),
  frames: process.stdout,
  unit: process.argv[2] ?? '',
  reader: process.argv[3] ?? '',
  helper: process.argv[4] ?? '',
  directory: process.argv[5] ?? '',
  pid: process.pid,
  ptyFork: nodePtyFork,
  atExit: close => void process.on('exit', close),
  exit: code => process.exit(code),
})
