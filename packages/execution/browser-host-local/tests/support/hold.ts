// node --experimental-strip-types tests/support/hold.ts <site origin> [<state directory> <run>]: holds a browser
// with one page open and prints the host's processes on one line; each line on its standard input opens one more
// page and prints how that went. It waits to be killed.
import { createInterface } from 'node:readline'
import { engineHelpers, hostProcesses, realWorld } from './real.ts'

const [origin = '', stateDirectory, run = 'run-hold'] = process.argv.slice(2)
const others = new Set(engineHelpers())
const running = () => [...hostProcesses(), ...engineHelpers().filter(pid => !others.has(pid))]
const world = await realWorld(run, stateDirectory)
const open = () =>
  world.instance.open('scope', { tab: null, destination: { url: `${origin}/seat/plain` } })
const opened = await open()
process.stdout.write(`${JSON.stringify({ opened, processes: running() })}\n`)
createInterface({ input: process.stdin }).on('line', async () => {
  process.stdout.write(`${JSON.stringify({ opened: await open(), processes: running() })}\n`)
})
setInterval(() => {}, 60_000)
