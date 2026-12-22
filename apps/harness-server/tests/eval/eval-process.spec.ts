// @module-tag slow
// Each case starts the server with its daemon, a storage process and two workers, and drives it through the command line client.
import { spawn } from 'node:child_process'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { EVAL_DROPPED_ROWS } from '../../src/eval/rows.ts'
import { startModelGateway, type ModelGateway } from '../fixtures/model-gateway.ts'
import {
  bodyOf,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  serverBin,
  testDistribution,
  writeOperator,
  type Rec,
  type Scratch,
} from '../r9/support.ts'
import { toolCallsThenText, toolUsage } from '../support/release-tree.ts'
import { registerAndLogin, until, untilRunEnded } from '../rows/session-diagnostics/support.ts'

const evalBin = join(dirname(serverBin), 'eval', 'bin.js')
const LIST = JSON.stringify({ command: 'list', intent: 'test call', params: { path: '.' } })
// On a loaded machine a worker takes longer to come up than the default of the release tests allows.
const READINESS_MS = 120_000
const SHUTDOWN_MS = 30_000

type World = Readonly<{
  scratch: Scratch
  gateway: ModelGateway
  records(): Rec[]
  omne(args: readonly string[], credential?: string): ReturnType<typeof runOmne>
  stop(): Promise<number | null>
  kill(): void
}>

const opened: World[] = []

afterEach(async () => {
  for (const world of opened.splice(0)) {
    world.kill()
    await world.gateway.close()
    world.scratch.remove()
  }
})

async function open(bin: string): Promise<World> {
  const scratch = newScratch('eval-process-')
  const gateway = await startModelGateway(
    toolCallsThenText(() => [{ id: 'call_eval_list', tool: 'Files', arguments: LIST }]),
  )
  const port = await freePort()
  const operatorPath = join(scratch.base, 'operator.json')
  writeOperator(
    operatorPath,
    operatorLayer({ storageRoot: scratch.storageRoot, port, modelRoute: gateway.url }),
  )
  const child = spawn(
    process.execPath,
    [
      bin,
      'serve',
      '--distribution',
      testDistribution(scratch.stateRoot),
      '--operator',
      operatorPath,
      '--readiness-timeout-ms',
      String(READINESS_MS),
      '--shutdown-deadline-ms',
      String(SHUTDOWN_MS),
      '--state-root',
      scratch.stateRoot,
      '--stop-on-stdin-close',
    ],
    {
      env: { ...process.env, NO_COLOR: '1', NODE_EXTRA_CA_CERTS: gateway.certPath },
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: true,
    },
  )
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
  child.stdin.on('error', () => {})
  const closed = new Promise<number | null>(resolve => child.on('close', resolve))
  const records = () =>
    stdout
      .split('\n')
      .filter(line => line.startsWith('{'))
      .map(line => JSON.parse(line) as Rec)
  const home = join(scratch.base, 'omne-home')
  const world: World = {
    scratch,
    gateway,
    records,
    omne: (args, credential) =>
      runOmne({
        args,
        home,
        server: `http://127.0.0.1:${String(port)}`,
        cwd: scratch.base,
        ...(credential === undefined ? {} : { credential }),
      }),
    stop: () => {
      child.stdin.end()
      return closed
    },
    kill: () => {
      if (child.pid === undefined || child.exitCode !== null) return
      try {
        process.kill(-child.pid, 'SIGKILL')
      } catch {}
    },
  }
  opened.push(world)
  let ended = false
  void closed.then(() => (ended = true))
  await until(
    () => ended || stdout.includes('"accepting":true'),
    'the server to accept',
    2 * READINESS_MS + 30_000,
  )
  expect(ended, `the server ended before it accepted\n${stdout}\n${stderr}`).toBe(false)
  return world
}

const rowsOf = (records: readonly Rec[]): Set<string> =>
  new Set(
    records
      .map(record => (record.kind === 'child-record' ? (record['record'] as Rec) : record))
      .filter(record => record.kind === 'row-state')
      .map(record => String(record['id'])),
  )

async function createdSession(
  world: World,
): Promise<Readonly<{ session: string; attendance: unknown }>> {
  await registerAndLogin(world.omne, 'eval', 'eval-pw-PROCESS-7c2e')
  const created = await world.omne(['create-session', '--definition', 'coding'])
  expect(created.status, created.stderr).toBe(0)
  const session = String(bodyOf(created)['session'])
  const listed = await world.omne(['list-sessions'])
  expect(listed.status, listed.stderr).toBe(0)
  const sessions = bodyOf(listed)['sessions'] as readonly Readonly<Record<string, unknown>>[]
  return { session, attendance: sessions.find(item => item['session'] === session)?.['attendance'] }
}

describe('the eval entry beside the release entry', () => {
  it(
    'serves without the listed rows, creates its sessions unattended, and takes one of them through a round with a tool call',
    { timeout: 600_000 },
    async () => {
      const world = await open(evalBin)
      const rows = rowsOf(world.records())
      expect(rows.has('session-access')).toBe(true)
      expect(EVAL_DROPPED_ROWS.filter(id => rows.has(id))).toEqual([])

      const { session, attendance } = await createdSession(world)
      expect(attendance).toBe('unattended')

      const sent = await world.omne([
        'send-input',
        '--session',
        session,
        '--text',
        'list the files',
      ])
      expect(sent.status, sent.stderr).toBe(0)
      const { run } = await untilRunEnded(world.omne, session, 120_000)
      expect(run['terminal'], JSON.stringify(run)).toMatchObject({ outcome: 'completed' })
      expect(world.gateway.requests()).toBe(2)
      expect(await world.stop()).toBe(0)
      expect(toolUsage(world.scratch.storageRoot)).toMatchObject([
        { tool: 'Files', outcome: 'completed' },
      ])
    },
  )

  it(
    'the release entry on the same scenario has the listed rows and creates its sessions attended',
    { timeout: 600_000 },
    async () => {
      const world = await open(serverBin)
      const rows = rowsOf(world.records())
      expect(EVAL_DROPPED_ROWS.filter(id => !rows.has(id))).toEqual([])

      const { attendance } = await createdSession(world)
      expect(attendance).toBe('attended')
      expect(await world.stop()).toBe(0)
    },
  )
})
