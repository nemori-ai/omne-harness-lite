// @module-tag slow
// A stop the daemon says while its child still loads: the channel keeps it until the child listens, and hands it on once.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { DEFAULT_SHUTDOWN_DEADLINE_MS } from '../../src/local/operator-defaults.ts'
import { claimLabRoot } from '../../src/state-instance.ts'
import { STOP_WORD } from '../../src/stop-requests.ts'
import {
  freePort,
  operatorLayer,
  releaseAskingNobody,
  serverBin,
  writeOperator,
} from '../r9/support.ts'

const root = realpathSync(mkdtempSync(join('/tmp', 'told-early-')))
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started)
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
  rmSync(root, { recursive: true, force: true })
})

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const distribution = join(root, 'distribution.json')
writeFileSync(distribution, JSON.stringify(releaseAskingNobody()))

it.each([
  ['the storage service of the lab', labBin, ['storage']],
  ['a worker of the lab', labBin, ['worker', '--slot', '1']],
  ['the storage service of the release', serverBin, ['storage']],
  ['a worker of the release', serverBin, ['worker', '--slot', '1']],
] as const)('%s stops, and does not come up first', { timeout: 60_000 }, async (_, bin, role) => {
  const state = mkdtempSync(join(root, 'state-'))
  const home = mkdtempSync(join(root, 'home-'))
  // As the daemon of the lab does before it starts a child; the release takes the directory as it is.
  if (bin === labBin) claimLabRoot(state)
  const operator = join(home, 'operator.json')
  const layer = operatorLayer({ storageRoot: join(state, 'storage'), port: await freePort() })
  writeOperator(operator, layer)
  const files = ['--state-root', state, '--distribution', distribution, '--operator', operator]
  const limits = ['--readiness-timeout-ms', '60000', '--shutdown-deadline-ms', '10000']
  const child = spawn(process.execPath, [bin, 'serve', '--role', ...role, ...files, ...limits], {
    cwd: root,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: home,
      USERPROFILE: home,
      OMNE_SERVER_HOME: home,
      OMNE_WAIT_STORAGE_IPC: '1',
      OMNE_LAB_CHILD: JSON.stringify({ wall: 0, at: 0, speed: 1 }),
    },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  started.push(child)
  let said = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (said += chunk))
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => (said += chunk))
  const ended = new Promise<number | null>(resolve => child.once('close', resolve))
  child.send({ control: STOP_WORD })
  const late = new Promise<string>(resolve => {
    setTimeout(() => resolve('still there'), DEFAULT_SHUTDOWN_DEADLINE_MS).unref()
  })
  expect(await Promise.race([ended, late]), said.slice(-2000)).toBe(4)
  expect(said).not.toContain('"accepting":true')
})
