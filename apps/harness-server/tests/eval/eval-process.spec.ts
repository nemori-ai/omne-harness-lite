// @module-tag slow
// Each case starts the server with its daemon, a storage process and two workers, and drives it through the command line client.
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterEach, describe, expect, it } from 'vitest'
import { userTextMessage } from '@omne-harness/session-protocol'
import { EVAL_GOAL_PROMPT } from '../../src/eval/goal.ts'
import { EVAL_DROPPED_ROWS } from '../../src/eval/rows.ts'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import {
  startModelGateway,
  type GatewayScript,
  type ModelGateway,
} from '../fixtures/model-gateway.ts'
import {
  bodyOf,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  savedTenant,
  serverBin,
  testDistribution,
  writeOperator,
  type Rec,
  type Scratch,
} from '../r9/support.ts'
import {
  savedClients,
  sessionRef,
  tenantOf,
  type ProtocolClients,
} from '../support/protocol-clients.ts'
import { PROPOSE } from './goal-calls.ts'
import { toolCallsThenText, toolUsage } from '../support/release-tree.ts'
import { registerAndLogin, until, untilRunEnded } from '../rows/session-diagnostics/support.ts'

const evalBin = join(dirname(serverBin), 'eval', 'bin.js')
const LIST = JSON.stringify({ command: 'list', intent: 'test call', params: { path: '.' } })
// On a loaded machine a worker takes longer to come up than the default of the release tests allows.
const READINESS_MS = 120_000
const SHUTDOWN_MS = 30_000

type World = Readonly<{
  scratch: Scratch
  home: string
  gateway: ModelGateway
  records(): Rec[]
  omne(args: readonly string[], credential?: string): ReturnType<typeof runOmne>
  clients(): ProtocolClients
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

const LIST_THEN_TEXT = toolCallsThenText(() => [
  { id: 'call_eval_list', tool: 'Files', arguments: LIST },
])

async function open(bin: string, script: GatewayScript = LIST_THEN_TEXT): Promise<World> {
  const scratch = newScratch('eval-process-')
  const gateway = await startModelGateway(script)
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
    home,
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
    clients: () => savedClients(port, home),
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
  const created = await world.omne([
    'create-session',
    '--definition',
    'general-purpose',
    '--model',
    'anthropic/claude-sonnet-5.6',
  ])
  expect(created.status, created.stderr).toBe(0)
  const session = String(bodyOf(created)['session'])
  const listed = await world.omne(['list-sessions'])
  expect(listed.status, listed.stderr).toBe(0)
  const sessions = bodyOf(listed)['sessions'] as readonly Readonly<Record<string, unknown>>[]
  return { session, attendance: sessions.find(item => item['session'] === session)?.['attendance'] }
}

const AGENT_WORDS = 'You are the agent a plugin brought.'

function agentPlugin(base: string): string {
  const root = join(base, 'eval-agent-plugin')
  const directory = 'agents/eval-agent'
  mkdirSync(join(root, directory), { recursive: true })
  const member = { point: 'agent.definitions', key: 'eval-agent', directory }
  const manifest = {
    schema: 1,
    name: 'eval-agent',
    summary: 'one agent',
    server: { members: [member] },
  }
  const definition = {
    name: 'eval-agent',
    type: 'master',
    summary: 'one agent',
    references: ['Files', 'Tools'].map(name => ({ category: 'tool', name, resident: true })),
    permissionBounds: [
      { capabilityId: 'tool.Agents', enforcementKey: 'tool.read', allowedSet: ['deny'] },
    ],
  }
  writeFileSync(join(root, 'plugin.json'), JSON.stringify(manifest))
  writeFileSync(
    join(root, directory, 'AGENT.md'),
    `---\n${JSON.stringify(definition)}\n---\n\n${AGENT_WORDS}\n`,
  )
  return root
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
    'a tenant publishes a plugin that carries an agent definition, and a session runs that agent: its words, its resident tools, its permission bounds',
    { timeout: 600_000 },
    async () => {
      const asks: Asked[] = []
      const answer = toolCallsThenText(() => [
        {
          id: 'call_eval_agents',
          tool: 'Tools',
          arguments: JSON.stringify({
            command: 'execute',
            params: { name: 'Agents', command: 'targets', arguments: {} },
          }),
        },
      ])
      const world = await open(evalBin, async request => {
        asks.push(request.asked)
        return answer(request)
      })
      await registerAndLogin(world.omne, 'eval', 'eval-pw-PROCESS-7c2e')
      const published = await world.omne([
        'asset',
        'create',
        'plugin:eval-agent',
        '--dir',
        agentPlugin(world.scratch.base),
      ])
      expect(published.status, published.stderr).toBe(0)

      const create = () => world.omne(['create-session', '--definition', 'eval-agent'])
      let created = await create()
      for (let left = 60; created.status !== 0 && left > 0; left -= 1) {
        await sleep(1000)
        created = await create()
      }
      expect(created.status, created.stderr).toBe(0)
      const session = String(bodyOf(created)['session'])
      const sent = await world.omne(['send-input', '--session', session, '--text', 'go'])
      expect(sent.status, sent.stderr).toBe(0)
      await untilRunEnded(world.omne, session, 120_000)

      expect(asks[0]?.tools.map(tool => tool.name).toSorted()).toEqual(['Files', 'Tools'])
      expect(asks[0]?.system).toContain(AGENT_WORDS)
      expect(asks[1]?.transcript).toContain('a rule or a prohibition does not allow it')
      expect(await world.stop()).toBe(0)
    },
  )

  it(
    'an agent there sets its goal by proposing one: /goal hands it the prompt of the assembly, no card is put up, the goal stands for nobody, and the check before the end judges it',
    { timeout: 600_000 },
    async () => {
      const asks: Asked[] = []
      let release = (): void => {}
      const held = new Promise<void>(resolve => (release = resolve))
      const answer = toolCallsThenText(() => [PROPOSE])
      const world = await open(evalBin, async request => {
        asks.push(request.asked)
        if (asks.length === 2) await held
        return answer(request)
      })
      const { session } = await createdSession(world)
      const clients = world.clients()
      const where = { tenant: tenantOf(savedTenant(world.home)), session: sessionRef(session) }

      // As the client of the eval sends it: the words alone, without what the sender saw them name.
      const message = await userTextMessage('/goal 写一份改动说明', 'in-eval-goal')
      const ids = { acceptId: 'accept-eval-goal', inputId: 'in-eval-goal' }
      const sent = await clients.session['send-input']({ ...where, ...ids, message })
      expect(sent).toMatchObject({ outcome: 'succeeded' })
      await until(() => asks.length >= 2, 'the request after the call of propose', 240_000)
      expect(asks[0]?.carries(EVAL_GOAL_PROMPT)).toBe(true)
      expect(asks[0]?.carries('confirm it on a card')).toBe(false)
      expect(asks[1]?.carries('The goal stands as revision 1 and cannot be revised')).toBe(true)

      const read = await clients.goal['read-goal'](where)
      expect(read).toMatchObject({ outcome: 'succeeded' })
      const goal = (read as { body?: { goal?: { history: { operation: string }[] } } }).body?.goal
      expect(goal).toMatchObject({
        state: { status: 'active', attendance: 'unattended', revision: 1 },
        history: [{ revision: 1, via: 'direct', words: null, draftedBy: 'agent' }],
      })
      expect(goal?.history[0]).toMatchObject({ confirmedBy: goal?.history[0]?.operation })
      release()
      await untilRunEnded(world.omne, session, 240_000)
      expect(
        asks.slice(2).some(each => each.carries('the goal of this session is not met yet')),
      ).toBe(true)
      expect(await world.stop()).toBe(0)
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

it('takes no --install-root: the eval assembly has no version pointer to check', () => {
  const refused = spawnSync(process.execPath, [evalBin, 'serve', '--install-root', '/versions'], {
    encoding: 'utf8',
  })
  expect(refused.status).toBe(2)
  expect(refused.stderr).toContain("'--install-root'")
})
