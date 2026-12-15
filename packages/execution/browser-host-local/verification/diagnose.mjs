// One minute on a machine: does the browser backend of this system work here, and if not, what is missing?
// usage: pnpm run build && node verification/diagnose.mjs <host executable> [<state directory> <server process id>]
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { diagnoseBrowser, serverRun } from '../dist/index.js'

const [executable, given, server] = process.argv.slice(2)
const stateDirectory = given ?? mkdtempSync(join(tmpdir(), 'omne-browser-diagnose-'))
const diagnosis = await diagnoseBrowser(process.platform, {
  host: () => (executable === undefined ? undefined : { executable, stateDirectory }),
  run: await serverRun(process.platform, Number(server ?? process.pid)),
  clock: () => new Date().toISOString(),
  log: () => {},
})
if (given === undefined) rmSync(stateDirectory, { recursive: true, force: true })
process.stdout.write(`${JSON.stringify(diagnosis, null, 2)}\n`)
process.exitCode = diagnosis.problem === null && diagnosis.seatTouched === null ? 0 : 1
