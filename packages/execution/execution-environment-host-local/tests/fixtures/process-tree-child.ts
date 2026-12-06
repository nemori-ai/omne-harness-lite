// A child that leaves when its parent does: EOF on the lifeline fd 3 is the parent's death.
import { Socket } from 'node:net'
import { watchLifeline } from '../../src/process-tree.ts'

const control = new Socket({ fd: 3, readable: true, writable: false })
control.on('error', () => undefined)
watchLifeline(control, () => process.exit(23))
control.resume()
setInterval(() => undefined, 1000)
