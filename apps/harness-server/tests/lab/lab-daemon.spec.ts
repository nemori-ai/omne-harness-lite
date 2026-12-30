// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { interfaceProtocol } from '@omne-harness/interface-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { connectStorage, leaseKeyOf } from '@omne-harness/sqlite-provider'
import { afterAll, describe, expect, it } from 'vitest'
import { socketDirectory } from '../../src/control-path.ts'
import { socketOf } from '../../src/daemon-supervision.ts'
import { TENANT_UNIT_DOMAIN } from '../../src/unit-gate.ts'
import {
  bodyOf,
  distributionPath,
  freePort,
  killTree,
  runOmne,
  savedLoginProof,
  savedTenant,
  serverBin,
} from '../r9/support.ts'
import {
  protocolTransport,
  savedClients,
  savedCredentials,
  tenantOf,
} from '../support/protocol-clients.ts'
import { startSlots } from '../support/lab-placement.ts'
import { doorTo } from '../support/worker-door.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join('/tmp', 'lab-daemon-')))
prepareKeychain(root)
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

const env = (serverHome: string): NodeJS.ProcessEnv => ({
  PATH: process.env['PATH'] ?? '',
  HOME: root,
  USERPROFILE: root,
  OMNE_SERVER_HOME: serverHome,
  NO_COLOR: '1',
})
const key = () => ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')

function lab(args: readonly string[], serverHome: string, input?: string) {
  const child = spawn(process.execPath, [labBin, ...args], {
    cwd: root,
    env: env(serverHome),
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  started.push(child)
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
  child.stdin.on('error', () => {})
  if (input !== undefined) child.stdin.end(input)
  const ended = new Promise<number | null>(resolve => child.on('close', resolve))
  return { child, ended, out: () => stdout, err: () => stderr }
}

async function until(holds: () => boolean | Promise<boolean>, what: string, ms = 60_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return
    await new Promise(done => setTimeout(done, 200))
  }
  throw new Error(`timed out waiting for ${what}`)
}

type Readings = Readonly<{ commits: readonly Readonly<{ committed: number }>[] }>
type Line = Readonly<Record<string, unknown>> & Readonly<{ kind?: string; storage?: Readings }>

/** The lines the daemon itself wrote: what a child wrote comes wrapped and is not counted here. */
const linesOf = (out: string, kind: string): Line[] =>
  out
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Line)
    .filter(line => line.kind === kind)

const committed = (line: Line | undefined): number =>
  (line?.storage?.commits ?? []).reduce((sum, item) => sum + item.committed, 0)

/** The pile events the canvas still owes to the outside, in every database under a state directory. */
function owedPileEvents(under: string): Readonly<{ tables: number; owed: number }> {
  let count = 0
  let tables = 0
  for (const entry of readdirSync(under, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.sqlite')) continue
    // No wait for a lock: a domain a worker holds exclusively stays locked, and waiting for each would let the connection idle out.
    const db = new DatabaseSync(join(entry.parentPath, entry.name), { readOnly: true })
    try {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'canvas_pile_events'").get()
      const rows = has && db.prepare('SELECT count(*) AS n FROM canvas_pile_events').get()
      tables += has === undefined ? 0 : 1
      count += Number((rows as { n: number } | undefined)?.n ?? 0)
    } catch {
      // A domain another process holds open for writing is not the storage service's: the piles are not there.
    } finally {
      db.close()
    }
  }
  return { tables, owed: count }
}

const WORDS = '把待办整理一下'
const ONE_PIXEL = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  each => each.charCodeAt(0),
)
const SCRIPT = {
  steps: [
    {
      when: { has: [WORDS], lacks: ['call_lab_list'] },
      call: [
        {
          id: 'call_lab_list',
          tool: 'Files',
          arguments: { command: 'list', params: { path: '.' } },
        },
      ],
    },
    { when: { has: [WORDS, 'call_lab_list'] }, say: '整理好了。' },
  ],
}

/** A run that does not end by itself: every model call answers with one more call of a tool that holds it open. */
const KEEPS_OPEN = {
  steps: Array.from({ length: 40 }, (_, index) => index + 1).map(at => ({
    when: {
      has: at === 1 ? [WORDS] : [WORDS, `call_keep_${String(at - 1)}`],
      lacks: [`call_keep_${String(at)}`],
    },
    call: [
      {
        id: `call_keep_${String(at)}`,
        tool: 'Shell',
        arguments: {
          command: 'execute',
          intent: 'hold the run open',
          params: { script: 'sleep 30' },
        },
      },
    ],
  })),
}

describe('the lab assembly under the daemon profile', () => {
  it(
    'answers the model by the script in every process, and gives the readings and the time through the daemon',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const home = join(root, 'home')
      const workspace = join(root, 'workspace')
      mkdirSync(workspace, { recursive: true })
      writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
      const script = join(root, 'script.json')
      writeFileSync(script, JSON.stringify(SCRIPT))
      const distribution = join(root, 'daemon.distribution.json')
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 1 }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)

      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      let gone: number | null | undefined
      void serving.ended.then(code => (gone = code))
      await until(
        () => {
          if (gone !== undefined)
            throw new Error(
              `the lab daemon ended with ${String(gone)}: ${serving.err().slice(-2000)}`,
            )
          return linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true)
        },
        'the lab daemon to accept',
        120_000,
      )
      expect(linesOf(serving.out(), 'startup-result')[0]).toMatchObject({ profile: 'daemon' })
      const server = `http://127.0.0.1:${String(port)}`
      const omne = (args: readonly string[], credential?: string) =>
        runOmne({
          args,
          home: join(root, 'omne'),
          server,
          cwd: root,
          ...(credential === undefined ? {} : { credential }),
        })
      const credential = `pw-${randomBytes(8).toString('hex')}`
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'lab'], credential)).status).toBe(0)
      const created = await omne(['create-session', '--definition', 'general-purpose'])
      const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
      expect(session, created.stdout + created.stderr).not.toBe('')
      expect((await omne(['send-input', '--session', session, '--text', WORDS])).status).toBe(0)
      let history = ''
      await until(async () => {
        history = (await omne(['read-history', '--session', session])).stdout
        return /run\.terminal: .* ended: completed/u.test(history)
      }, 'the run to end')
      expect(history).toContain('整理好了。')

      // The one tool call of the run was handed over under the slot its intent named: this worker's own.
      const unit = await connectStorage(join(socketDirectory(join(home, 'state')), 'worker-1.unit'))
      const standing = await unit.ask('tool.standing', null)
      await unit.close()
      expect(standing).toMatchObject({
        kind: 'answered',
        answer: { own: { slot: 'worker-1' }, handed: { here: 1, elsewhere: 0, unnamed: 0 } },
      })

      const steps = linesOf(serving.out(), 'lab-step')
      expect(steps.map(step => step['step'])).toEqual([0, 1])
      expect(committed(steps[0])).toBeGreaterThan(0)
      // What a step wrote is committed in the storage service before the next request leaves the worker.
      expect(committed(steps[1])).toBeGreaterThan(committed(steps[0]))

      serving.child.stdin?.write('readings\n')
      await until(() => linesOf(serving.out(), 'lab-storage').length === 1, 'the readings line')
      const [answered] = linesOf(serving.out(), 'lab-storage')
      expect(answered?.['ok']).toBe(true)
      expect(committed(answered)).toBeGreaterThanOrEqual(committed(steps[1]))

      const timeLines = () =>
        linesOf(serving.out(), 'lab-time').filter(l => l['command'] !== 'start')
      serving.child.stdin?.write('read\n')
      await until(() => timeLines().length === 1, 'the time of the lab')
      serving.child.stdin?.write('skip 2h\n')
      await until(() => timeLines().length === 2, 'the skip to be answered')
      const [before, after] = timeLines()
      expect(after).toMatchObject({ ok: true, command: 'skip' })
      const moved = Date.parse(String(after?.['wall'])) - Date.parse(String(before?.['wall']))
      expect(moved).toBeGreaterThanOrEqual(2 * 3_600_000)
      expect(moved).toBeLessThan(2 * 3_600_000 + 60_000)

      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )

  it(
    'steps a second round of every session of one tenant when two workers serve it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const home = join(root, 'home-two')
      const workspace = join(root, 'workspace-two')
      mkdirSync(workspace, { recursive: true })
      writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
      const list = (id: string) => ({
        id,
        tool: 'Files',
        arguments: { command: 'list', params: { path: '.' } },
      })
      const TWO_ROUNDS = {
        steps: [
          { when: { has: ['round-1'], lacks: ['call_round_1'] }, call: [list('call_round_1')] },
          { when: { has: ['round-1', 'call_round_1'], lacks: ['round-2'] }, say: '第一轮好了。' },
          { when: { has: ['round-2'], lacks: ['call_round_2'] }, call: [list('call_round_2')] },
          { when: { has: ['round-2', 'call_round_2'] }, say: '第二轮好了。' },
        ],
      }
      const script = join(root, 'script-two.json')
      writeFileSync(script, JSON.stringify(TWO_ROUNDS))
      const distribution = join(root, 'two-workers.distribution.json')
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2 }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)
      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      let gone: number | null | undefined
      void serving.ended.then(code => (gone = code))
      await until(
        () => {
          if (gone !== undefined)
            throw new Error(
              `the lab daemon ended with ${String(gone)}: ${serving.err().slice(-2000)}`,
            )
          return linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true)
        },
        'the lab daemon to accept',
        120_000,
      )
      const server = `http://127.0.0.1:${String(port)}`
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const omne = (args: readonly string[]) =>
        runOmne({ args, home: join(root, 'omne-two'), server, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'two-workers'])).status).toBe(0)
      const sessions: string[] = []
      for (let index = 0; index < 4; index += 1) {
        const created = await omne(['create-session', '--definition', 'general-purpose'])
        const session =
          (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
        expect(session, created.stdout + created.stderr).not.toBe('')
        sessions.push(session)
      }
      const ended = (history: string) =>
        (history.match(/run\.terminal: .* ended: completed/gu) ?? []).length
      const histories = async () =>
        Promise.all(
          sessions.map(async session => ({
            session,
            history: (await omne(['read-history', '--session', session])).stdout,
          })),
        )
      const fates = async (ids: readonly string[]) =>
        Promise.all(
          sessions.map(async (session, index) => ({
            session,
            fate: (
              await omne(['read-input-fate', '--session', session, '--input-id', ids[index] ?? ''])
            ).stdout,
          })),
        )
      const everyRound = async (done: number, what: string, ms: number, ids: readonly string[]) => {
        try {
          await until(
            async () => (await histories()).every(item => ended(item.history) >= done),
            what,
            ms,
          )
        } catch (cause) {
          const seen = await histories()
          const held = await fates(ids)
          const stuck = held
            .map(item => /"run":"([^"]+)"/u.exec(item.fate)?.[1])
            .filter((id): id is string => id !== undefined)
          const said = serving
            .err()
            .split('\n')
            .filter(line => stuck.some(id => line.includes(id)) || line.includes('not on slot'))
          throw new Error(
            `${String(cause)}; ended per session: ${JSON.stringify(
              seen.map(item => [item.session, ended(item.history)]),
            )}; fates: ${JSON.stringify(held.map(item => [item.session, item.fate.slice(0, 200)]))}; routes: ${JSON.stringify(
              linesOf(serving.out(), 'route').slice(-8),
            )}; server: ${said.slice(-60).join(' | ')}`,
          )
        }
      }
      const firstIds = sessions.map((_, index) => `round-1-${String(index)}`)
      for (const [index, session] of sessions.entries())
        expect(
          (
            await omne([
              'send-input',
              '--session',
              session,
              '--input-id',
              firstIds[index] ?? '',
              '--text',
              'round-1',
            ])
          ).status,
        ).toBe(0)
      await everyRound(1, 'the first round of every session to end', 120_000, firstIds)
      const secondIds = sessions.map((_, index) => `round-2-${String(index)}`)
      for (const [index, session] of sessions.entries())
        expect(
          (
            await omne([
              'send-input',
              '--session',
              session,
              '--input-id',
              secondIds[index] ?? '',
              '--text',
              'round-2',
            ])
          ).status,
        ).toBe(0)
      await everyRound(2, 'the second round of every session to end', 60_000, secondIds)
      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )

  it(
    'leaves the storage out of the step lines of a run that does not read it, and still answers the readings',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const home = join(root, 'home-unread')
      const workspace = join(root, 'workspace-unread')
      mkdirSync(workspace, { recursive: true })
      writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
      const script = join(root, 'script-unread.json')
      writeFileSync(script, JSON.stringify(SCRIPT))
      const distribution = join(root, 'unread.distribution.json')
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2 }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)
      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
          '--no-step-readings',
        ],
        home,
      )
      let gone: number | null | undefined
      void serving.ended.then(code => (gone = code))
      await until(
        () => {
          if (gone !== undefined)
            throw new Error(
              `the lab daemon ended with ${String(gone)}: ${serving.err().slice(-2000)}`,
            )
          return linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true)
        },
        'the lab daemon to accept',
        120_000,
      )
      const server = `http://127.0.0.1:${String(port)}`
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const omne = (args: readonly string[]) =>
        runOmne({ args, home: join(root, 'omne-unread'), server, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'unread'])).status).toBe(0)
      const created = await omne(['create-session', '--definition', 'general-purpose'])
      const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
      expect(session, created.stdout + created.stderr).not.toBe('')
      expect((await omne(['send-input', '--session', session, '--text', WORDS])).status).toBe(0)
      await until(
        async () =>
          /run\.terminal: .* ended: completed/u.test(
            (await omne(['read-history', '--session', session])).stdout,
          ),
        'the run to end',
      )

      const steps = linesOf(serving.out(), 'lab-step')
      expect(steps.map(step => [step['step'], step['storage']])).toEqual([
        [0, null],
        [1, null],
      ])
      serving.child.stdin?.write('readings\n')
      await until(() => linesOf(serving.out(), 'lab-storage').length === 1, 'the readings line')
      const [answered] = linesOf(serving.out(), 'lab-storage')
      expect(answered?.['ok']).toBe(true)
      expect(committed(answered)).toBeGreaterThan(0)
      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )

  it(
    'runs a tenant-wide job on one worker only when two workers serve the tenant',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const home = join(root, 'home-jobs')
      const workspace = join(root, 'workspace-jobs')
      mkdirSync(workspace, { recursive: true })
      writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
      const script = join(root, 'script-jobs.json')
      writeFileSync(script, JSON.stringify({ steps: [] }))
      const distribution = join(root, 'jobs.distribution.json')
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
        rows: readonly { id: string; config: object }[]
      }
      // A round of the schedules every second: a worker that should not dispatch would be seen judging at once.
      const rows = bundled.rows.map(row =>
        row.id === 'schedule' ? { ...row, config: { dispatch: { intervalMs: 1_000 } } } : row,
      )
      writeFileSync(distribution, JSON.stringify({ ...bundled, rows, workers: 2 }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)
      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      let gone: number | null | undefined
      void serving.ended.then(code => (gone = code))
      await until(
        () => {
          if (gone !== undefined)
            throw new Error(
              `the lab daemon ended with ${String(gone)}: ${serving.err().slice(-2000)}`,
            )
          return linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true)
        },
        'the lab daemon to accept',
        120_000,
      )
      const server = `http://127.0.0.1:${String(port)}`
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const omne = (args: readonly string[]) =>
        runOmne({ args, home: join(root, 'omne-jobs'), server, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'jobs'])).status).toBe(0)
      const created = await omne(['create-session', '--definition', 'general-purpose'])
      const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
      expect(session, created.stdout + created.stderr).not.toBe('')

      const runs = () =>
        linesOf(serving.out(), 'child-record').flatMap(line => {
          const record = line['record'] as
            | (Record<string, unknown> & { fields?: { text?: unknown } })
            | undefined
          if (
            record?.['kind'] !== 'telemetry' ||
            record['signal'] !== 'log' ||
            record['component'] !== 'work-unit'
          )
            return []
          const text = typeof record.fields?.text === 'string' ? record.fields.text : ''
          return text.startsWith('tenant job started: job=') ? [{ slot: line['slot'], text }] : []
        })
      const tenantOf = (line: { text: string }) => /tenant=([^\s]+)/u.exec(line.text)?.[1] ?? ''
      const jobOf = (line: { text: string }) => /job=([^\s]+)/u.exec(line.text)?.[1] ?? ''
      const JOBS = [
        'canvas-piles',
        'context-compaction',
        'dispatch',
        'drb-maintenance',
        'drb-outbox',
        'goal',
        'history-index',
        'mcp-events',
        'media-sweep',
        'notification',
        'schedule',
        'schedule-notification',
        'upload-sweep',
        'workspace.file-writes',
      ]
      // A beat that comes after the tenant exists, on every worker at once.
      serving.child.stdin?.write('skip 10m\n')
      await until(
        () => JOBS.every(job => runs().some(line => jobOf(line) === job)),
        'every tenant job to run',
        90_000,
      )
      await new Promise(done => setTimeout(done, 5_000))
      const seen = runs()
      expect(new Set(seen.map(tenantOf)).size).toBe(1)
      // Each job of the tenant started once, and all of them on the worker that holds the tenant unit.
      expect(seen.map(jobOf).sort()).toEqual(JOBS)
      expect(new Set(seen.map(line => line.slot)).size).toBe(1)

      // A pile changed through either worker is told by the worker that holds the tenant: requests with no session
      // go to the workers in turn, and what the other one kept is taken on the notice of its commit.
      const omneHome = join(root, 'omne-jobs')
      let sent = 0
      const canvas = async (operation: string, body: Record<string, unknown>) => {
        sent += 1
        const response = await fetch(`${server}/api/canvas/v1/${operation}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${savedLoginProof(omneHome)}`,
            'omne-message-id': `m-canvas-${String(sent)}`,
          },
          body: JSON.stringify({ tenant: savedTenant(omneHome), canvas: 'main', ...body }),
        })
        const text = await response.text()
        expect((JSON.parse(text) as { outcome?: string }).outcome, text).toBe('succeeded')
      }
      const sessionOnCanvas = (ref: string, x: number) =>
        canvas('place', { reference: { kind: 'session.session', ref }, at: { x, y: 0 } })
      await sessionOnCanvas(session, 0)
      await sessionOnCanvas(`${session}-other`, 400)
      const changes: (readonly [string, Record<string, unknown>])[] = [
        ['pile', { pile: 'p1', items: ['i1'] }],
        ['pile', { pile: 'p1', items: ['i2'] }],
        ['arrange', { piles: [{ pile: 'p1', name: '下周' }] }],
        ['scatter', { pile: 'p1' }],
      ]
      for (const [operation, body] of changes) {
        await canvas(operation, body)
        await until(
          () => owedPileEvents(home).owed === 0,
          `the pile event of ${operation} to be told`,
        )
      }
      expect(owedPileEvents(home)).toEqual({ tables: 1, owed: 0 })

      // A program runs in the worker that dispatches the tenant; the other worker's rounds do not judge it.
      const work = join(root, 'jobs-work.json')
      writeFileSync(
        work,
        JSON.stringify({ kind: 'program', programRef: 'lab.sleep', input: { seconds: 8 } }),
      )
      const direct = await omne(['schedule', 'start-job', '--work-file', work, '--start-id', 'd-1'])
      const job = String(bodyOf(direct)['job'])
      const shown = async () => bodyOf(await omne(['schedule', 'job', '--job', job]))
      await until(async () => (await shown())['state'] === 'concluded', 'the program to conclude')
      expect(await shown()).toMatchObject({ state: 'concluded', outcome: 'succeeded' })
      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )

  it(
    'pauses a session whose open run was cut off three times in a row: the run ends as paused, and the session is read as before (C23 of #2381)',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const home = join(root, 'home-paused')
      const workspace = join(root, 'workspace-paused')
      mkdirSync(workspace, { recursive: true })
      const script = join(root, 'script-paused.json')
      writeFileSync(script, JSON.stringify(KEEPS_OPEN))
      const distribution = join(root, 'paused.distribution.json')
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2 }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)
      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      let gone: number | null | undefined
      void serving.ended.then(code => (gone = code))
      const alive = () => {
        if (gone !== undefined)
          throw new Error(
            `the lab daemon ended with ${String(gone)}: ${serving.err().slice(-2000)}`,
          )
      }
      await until(
        () => {
          alive()
          return linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true)
        },
        'the lab daemon to accept',
        120_000,
      )
      const server = `http://127.0.0.1:${String(port)}`
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const cli = join(root, 'omne-paused')
      const omne = (args: readonly string[]) =>
        runOmne({ args, home: cli, server, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'paused'])).status).toBe(0)
      const created = await omne(['create-session', '--definition', 'general-purpose'])
      const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
      expect(session, created.stdout + created.stderr).not.toBe('')
      expect((await omne(['send-input', '--session', session, '--text', WORDS])).status).toBe(0)
      const routed = () =>
        linesOf(serving.out(), 'route').findLast(line =>
          String(line['unit']).endsWith(`/${session}`),
        )
      await until(() => routed() !== undefined, 'the session to be routed')
      const restartsOf = (slot: unknown) =>
        linesOf(serving.out(), 'child-restarted').filter(line => line['slot'] === slot)
      const routesOf = () =>
        linesOf(serving.out(), 'route').filter(line => String(line['unit']).endsWith(`/${session}`))
      const holderPid = (slot: unknown) => {
        const first = (
          linesOf(serving.out(), 'startup-result')[0]?.['children'] as
            | readonly { slot?: number; pid?: number }[]
            | undefined
        )?.find(child => child.slot === slot)?.pid
        return Number(restartsOf(slot).at(-1)?.['pid'] ?? first)
      }
      // The holder is killed while the run waits on its Shell call: a kill during a model call leaves that call's
      // outcome unknown, the run fails when it is taken up again, and an idle session is not counted.
      const inShell = async () => {
        const entries = (await omne(['read-history', '--session', session])).stdout
          .split('\n')
          .filter(line => /^#\d+ /u.test(line))
        return /call\.bound: .*\/tool\/0\/result/u.test(entries.at(-1) ?? '')
      }
      for (let round = 1; round <= 3; round += 1) {
        await until(inShell, 'the run to wait on its Shell call', 90_000)
        await new Promise(done => setTimeout(done, 2_000))
        alive()
        const slot = routed()?.['slot']
        const pid = holderPid(slot)
        if (!(pid > 0)) throw new Error('no pid of the worker that holds the session')
        const restarts = restartsOf(slot).length
        const held = routesOf().length
        process.kill(pid, 'SIGKILL')
        await until(() => restartsOf(slot).length > restarts, 'the worker to start again')
        if (round === 3) break
        // A person who watches the session reads it: the worker of the slot claims it again and takes up the
        // open Run, which is at work again when its holder is killed the next time.
        expect((await omne(['read-history', '--session', session])).status).toBe(0)
        await until(() => routesOf().length > held, 'the session to be held again')
      }
      const told = () =>
        ['route', 'child-restarted', 'unit-paused', 'unit-isolated']
          .flatMap(kind => linesOf(serving.out(), kind))
          .map(line => JSON.stringify(line))
          .join('\n')
      await until(
        () => linesOf(serving.out(), 'unit-paused').length > 0,
        'the unit to be paused',
      ).catch(async (failure: unknown) => {
        const history = await omne(['read-history', '--session', session])
        throw new Error(
          `${String(failure)}\n${told()}\n${serving.err().slice(-2000)}\n${history.stdout.slice(-6000)}`,
        )
      })
      expect(
        linesOf(serving.out(), 'unit-paused').map(line => [line['unit'], line['interruptions']]),
      ).toEqual([[routed()?.['unit'], 3]])
      const clients = savedClients(port, cli)
      const tenant = tenantOf(savedTenant(cli))
      const waiting = async () =>
        clients.session['read-waiting']({ tenant, session: session as never }).catch(
          () => undefined,
        )
      await until(async () => {
        const read = await waiting()
        return read?.outcome === 'succeeded' && read.body.waiting !== null
      }, 'the session to wait for a person')
      const read = await waiting()
      expect(read?.outcome === 'succeeded' ? read.body.waiting?.cause : undefined).toMatchObject({
        kind: 'unit-paused',
        interruptions: 3,
      })
      const history = await omne(['read-history', '--session', session])
      expect(history.status, history.stderr).toBe(0)
      expect(linesOf(serving.out(), 'unit-isolated')).toEqual([])
      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )

  it.each([
    ['on and the tool declared: once', 'on', true, 1],
    ['off: never', 'off', true, 0],
    ['on and the tool not declared: never', 'undeclared', false, 0],
  ] as const)(
    'runs a tool call on the other worker when the worker that holds the session tells of a backlog and brings its result back to the session, with placing %s',
    { tags: ['slow'], timeout: 300_000 },
    async (_name, tag, declared, elsewhere) => {
      const home = join(root, `home-placed-${tag}`)
      const workspace = join(root, `workspace-placed-${tag}`)
      mkdirSync(workspace, { recursive: true })
      writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
      const PLACED = {
        steps: [
          {
            when: { has: ['列一下目录'], lacks: ['call_placed_list'] },
            call: [
              {
                id: 'call_placed_list',
                tool: 'Files',
                arguments: { command: 'list', params: { path: '.' } },
              },
            ],
          },
          { when: { has: ['列一下目录', 'call_placed_list'] }, say: '列好了。' },
        ],
      }
      const script = join(root, `script-placed-${tag}.json`)
      writeFileSync(script, JSON.stringify(PLACED))
      const distribution = join(root, `placed-${tag}.distribution.json`)
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      const placing = tag === 'off' ? {} : { callPlacement: { enabled: true, queueBound: 0 } }
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2, ...placing }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)
      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
          ...(declared ? ['--declare-placement', 'Files=host-files'] : []),
          '--simulate-queued',
          'worker-1=5',
        ],
        home,
      )
      let gone: number | null | undefined
      void serving.ended.then(code => (gone = code))
      await until(
        () => {
          if (gone !== undefined)
            throw new Error(
              `the lab daemon ended with ${String(gone)}: ${serving.err().slice(-2000)}`,
            )
          return linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true)
        },
        'the lab daemon to accept',
        120_000,
      )
      await startSlots(`http://127.0.0.1:${String(port)}`, [1, 2])
      const sockets = socketDirectory(join(home, 'state'))
      type Standing = Readonly<{
        own: { slot: string; queued: number } | null
        others: readonly Readonly<{ queued: number }>[]
        placing: boolean
        handed: { here: number; elsewhere: number; unnamed: number }
      }>
      const standingOf = async (worker: string): Promise<Standing> => {
        const unit = await connectStorage(join(sockets, `${worker}.unit`))
        try {
          const asked = await unit.ask('tool.standing', null)
          if (asked.kind !== 'answered') throw new Error(JSON.stringify(asked))
          return asked.answer as Standing
        } finally {
          await unit.close()
        }
      }
      await until(
        async () => {
          const [one, two] = [await standingOf('worker-1'), await standingOf('worker-2')]
          const heard = one.others.length === 1 && two.others[0]?.queued === 5
          return one.placing === (tag !== 'off') && two.placing === one.placing && heard
        },
        'both workers to hear of the rule and of the backlog worker-1 tells of',
        30_000,
      )
      const server = `http://127.0.0.1:${String(port)}`
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const omne = (args: readonly string[]) =>
        runOmne({ args, home: join(root, `omne-placed-${tag}`), server, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', `placed-${tag}`])).status).toBe(0)
      const histories: string[] = []
      const handed = async () => {
        const [one, two] = [await standingOf('worker-1'), await standingOf('worker-2')]
        return { one: one.handed, two: two.handed }
      }
      const most = elsewhere === 0 ? 3 : 6
      for (let tries = 0; tries < most && (await handed()).one.elsewhere === 0; tries += 1) {
        const made = await omne(['create-session', '--definition', 'general-purpose'])
        const session = (made.result?.['body'] as { session?: string } | undefined)?.session ?? ''
        expect(session, made.stdout + made.stderr).not.toBe('')
        const sent = await omne(['send-input', '--session', session, '--text', '列一下目录'])
        expect(sent.status).toBe(0)
        let history = ''
        await until(async () => {
          history = (await omne(['read-history', '--session', session])).stdout
          return /run\.terminal: .* ended: completed/u.test(history)
        }, 'the run that lists to end')
        histories.push(history)
      }
      const told = await handed()
      expect(told.one.elsewhere, JSON.stringify(told)).toBe(elsewhere)
      expect(told.two.elsewhere + told.one.unnamed + told.two.unnamed).toBe(0)
      expect(told.one.here + told.two.here).toBe(histories.length - elsewhere)
      if (elsewhere === 0) expect(told.one.here, JSON.stringify(told)).toBeGreaterThan(0)
      for (const history of histories) {
        expect(history).toContain('列好了。')
        expect(history).toContain('todo.md')
      }

      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )

  it(
    'has the worker that holds the tenant ask its clients when an agent on the other worker looks at the app',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const home = join(root, 'home-look')
      const workspace = join(root, 'workspace-look')
      mkdirSync(workspace, { recursive: true })
      const GLANCE = '看一眼窗口'
      const look = { command: 'look', params: { page: 'notes', theme: 'dark' } }
      const LOOKS = {
        steps: [
          {
            when: { has: [GLANCE], lacks: ['call_lab_look'] },
            call: [{ id: 'call_lab_look', tool: 'AppView', arguments: look }],
          },
          { when: { has: [GLANCE, 'call_lab_look'] }, say: '看到了。' },
        ],
      }
      const script = join(root, 'script-look.json')
      writeFileSync(script, JSON.stringify(LOOKS))
      const distribution = join(root, 'look.distribution.json')
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2 }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)
      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      await until(
        () => linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true),
        'the lab daemon to accept',
        120_000,
      )
      const server = `http://127.0.0.1:${String(port)}`
      await startSlots(server, [1, 2])
      const cli = join(root, 'omne-look')
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const omne = (args: readonly string[], at = server) =>
        runOmne({ args, home: cli, server: at, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'looker'])).status).toBe(0)
      const tenant = savedTenant(cli)
      const stateRoot = join(home, 'state')
      const storage = await connectStorage(socketOf(stateRoot, { role: 'storage' }))
      const scope = { kind: 'tenant', tenant } as const
      const holderOf = (domain: string) => storage.ownerOf(leaseKeyOf(scope, domain))

      // A client of the tenant observes through the front door: its call lands on the worker that holds the tenant.
      const client = createClient(
        interfaceProtocol,
        protocolTransport(server, savedCredentials(cli)),
      )
      const stop = new AbortController()
      const asked: string[] = []
      const frames = client.observe['observe-requests'](
        { tenant: tenantOf(tenant), client: 'stand-in' },
        { signal: stop.signal },
      )
      const answering = (async () => {
        for (;;) {
          const next = await frames.next()
          if (next.done === true) return
          asked.push(`${next.value.page} ${next.value.mode.theme}`)
          await client.deliver({
            tenant: tenantOf(tenant),
            client: 'stand-in',
            request: next.value.request,
            result: { kind: 'image', bytes: ONE_PIXEL, width: 1, height: 1 },
          })
        }
      })()
      try {
        let holder = ''
        await until(async () => {
          const held = await holderOf(TENANT_UNIT_DOMAIN)
          holder = held?.live === true ? held.owner : ''
          return holder !== ''
        }, 'a worker to hold the tenant')
        const other = holder === 'worker-1' ? 2 : 1
        const door = await doorTo(socketOf(stateRoot, { role: 'worker', slot: other }))
        const created = await omne(
          ['create-session', '--definition', 'general-purpose'],
          door.origin,
        )
        door.close()
        const session =
          (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
        expect(session, created.stdout + created.stderr).not.toBe('')
        expect(await holderOf(sessionDomainOf(tenant, session))).toEqual({
          owner: `worker-${String(other)}`,
          live: true,
        })

        expect((await omne(['send-input', '--session', session, '--text', GLANCE])).status).toBe(0)
        let history = ''
        await until(async () => {
          history = (await omne(['read-history', '--session', session])).stdout
          return /run\.terminal: .* ended: completed/u.test(history)
        }, 'the run that looks to end')
        expect(history).toContain('done AppView look page="notes" theme=dark')
        expect(asked).toEqual(['notes dark'])
        expect(await holderOf(TENANT_UNIT_DOMAIN)).toEqual({ owner: holder, live: true })
      } finally {
        stop.abort()
        await answering.catch(() => undefined)
        storage.close()
      }

      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )
})

describe('one tenant on two workers, with every session started at once', () => {
  it(
    'ends the first round of each of sixteen sessions, also when the worker that provides the tenant governance had to open it twice',
    { tags: ['slow'], timeout: 400_000 },
    async () => {
      const LISTS = {
        steps: [
          {
            when: { has: ['列一下目录'], lacks: ['call_burst_list'] },
            call: [
              {
                id: 'call_burst_list',
                tool: 'Files',
                arguments: { command: 'list', params: { path: '.' } },
              },
            ],
          },
          { when: { has: ['列一下目录', 'call_burst_list'] }, say: '列好了。' },
        ],
      }
      const home = join(root, 'home-burst')
      const workspace = join(root, 'workspace-burst')
      mkdirSync(workspace, { recursive: true })
      writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
      const script = join(root, 'script-burst.json')
      writeFileSync(script, JSON.stringify(LISTS))
      const distribution = join(root, 'burst.distribution.json')
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2 }))
      const port = await freePort()
      const setup = lab(
        ['setup', '--port', String(port), '--workspace', workspace],
        home,
        `${key()}\n`,
      )
      expect(await setup.ended, setup.err()).toBe(0)
      const serving = lab(
        [
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      await until(
        () => linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true),
        'the lab daemon to accept',
        120_000,
      )
      const server = `http://127.0.0.1:${String(port)}`
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const omne = (args: readonly string[]) =>
        runOmne({ args, home: join(root, 'omne-burst'), server, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'burst'])).status).toBe(0)
      const sessions: string[] = []
      for (let made = 0; made < 16; made += 1) {
        const created = await omne(['create-session', '--definition', 'general-purpose'])
        const session =
          (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
        expect(session, created.stdout + created.stderr).not.toBe('')
        sessions.push(session)
      }
      const sent = await Promise.all(
        sessions.map(session => omne(['send-input', '--session', session, '--text', '列一下目录'])),
      )
      expect(sent.map(each => each.status)).toEqual(sessions.map(() => 0))
      let ended = 0
      await until(
        async () => {
          const read = sessions.map(session => omne(['read-history', '--session', session]))
          const histories = (await Promise.all(read)).map(each => each.stdout)
          ended = histories.filter(each => /run\.terminal: .* ended: completed/u.test(each)).length
          return ended === sessions.length
        },
        'the first round of every session to end',
        150_000,
      ).catch((error: unknown) => {
        throw new Error(`${String(error)}: ${String(ended)} of ${String(sessions.length)} ended`)
      })
      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )
})

describe('the Worker slots of the machine, under the daemon profile', () => {
  const LISTS = {
    steps: [
      {
        when: { has: ['列一下目录'], lacks: ['call_slots_list'] },
        call: [
          {
            id: 'call_slots_list',
            tool: 'Files',
            arguments: { command: 'list', params: { path: '.' } },
          },
        ],
      },
      { when: { has: ['列一下目录', 'call_slots_list'] }, say: '列好了。' },
    ],
  }
  const budgeted = (tag: string, total: number): string => {
    const distribution = join(root, `slots-${tag}.distribution.json`)
    const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
    const stated = { ...bundled, workers: 2, workerSlots: { total } }
    writeFileSync(distribution, JSON.stringify(stated))
    return distribution
  }
  const set = async (tag: string): Promise<Readonly<{ home: string; port: number }>> => {
    const home = join(root, `home-slots-${tag}`)
    const workspace = join(root, `workspace-slots-${tag}`)
    mkdirSync(workspace, { recursive: true })
    writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
    const port = await freePort()
    const setup = lab(
      ['setup', '--port', String(port), '--workspace', workspace],
      home,
      `${key()}\n`,
    )
    expect(await setup.ended, setup.err()).toBe(0)
    return { home, port }
  }

  it(
    'does not start when the total cannot give each worker its floor, and says so',
    { tags: ['slow'], timeout: 120_000 },
    async () => {
      const { home } = await set('unfit')
      const serving = lab(['serve', '--distribution', budgeted('unfit', 9)], home)
      expect(await serving.ended, serving.err().slice(-2000)).toBe(2)
      expect(serving.err()).toContain(
        'daemon: workerSlots.total is 9, and 2 workers need at least 10: each always has 5',
      )
    },
  )

  it(
    'grants the one slot beyond the even shares to a worker that waits for slots, and takes slots back from it for the other once it is at rest',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const TOTAL = 21
      const SHARE = 10
      const { home, port } = await set('moved')
      // Below the size at which session writers share threads, each held session takes a slot of its own.
      const settings = join(home, 'config', 'server.json')
      const saved = JSON.parse(readFileSync(settings, 'utf8')) as object
      writeFileSync(settings, JSON.stringify({ ...saved, storage: { maxWorkers: 15 } }))
      const script = join(root, 'script-slots.json')
      writeFileSync(script, JSON.stringify(LISTS))
      const serving = lab(
        [
          'serve',
          '--distribution',
          budgeted('moved', TOTAL),
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      let gone: number | null | undefined
      void serving.ended.then(code => (gone = code))
      await until(
        () => {
          if (gone !== undefined)
            throw new Error(
              `the lab daemon ended with ${String(gone)}: ${serving.err().slice(-2000)}`,
            )
          return linesOf(serving.out(), 'startup-result').some(line => line['accepting'] === true)
        },
        'the lab daemon to accept',
        120_000,
      )
      await startSlots(`http://127.0.0.1:${String(port)}`, [1, 2])
      const sockets = socketDirectory(join(home, 'state'))
      type Told = Readonly<{ seq: number; limit: number; used: number; wants: number }>
      const toldBy = async (worker: string): Promise<Told | null> => {
        const unit = await connectStorage(join(sockets, `${worker}.unit`))
        try {
          const asked = await unit.ask('worker.slots', null)
          if (asked.kind !== 'answered') throw new Error(JSON.stringify(asked))
          return asked.answer as Told | null
        } finally {
          await unit.close()
        }
      }
      const samples: (readonly [Told | null, Told | null])[] = []
      const both = async (): Promise<readonly [Told | null, Told | null]> => {
        const told = [await toldBy('worker-1'), await toldBy('worker-2')] as const
        samples.push(told)
        return told
      }
      const shown = (waiting: Promise<void>): Promise<void> =>
        waiting.catch((error: unknown) => {
          throw new Error(`${String(error)}; last told: ${JSON.stringify(samples.slice(-3))}`)
        })
      await until(async () => {
        const [one, two] = await both()
        return one?.limit === SHARE && two?.limit === SHARE
      }, 'both workers to tell of the even share they are granted')

      const server = `http://127.0.0.1:${String(port)}`
      const credential = `pw-${randomBytes(8).toString('hex')}`
      const omne = (args: readonly string[], at = server) =>
        runOmne({ args, home: join(root, 'omne-slots'), server: at, cwd: root, credential })
      for (const step of ['register', 'login'])
        expect((await omne([step, '--login-identifier', 'slots'])).status).toBe(0)
      const read = (session: string, at = server) =>
        omne(['read-history', '--session', session], at)
      const sessions: string[] = []
      for (let made = 0; made < 24; made += 1) {
        const created = await omne(['create-session', '--definition', 'general-purpose'])
        const session =
          (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
        expect(session, created.stdout + created.stderr).not.toBe('')
        expect((await read(session)).status).toBe(0)
        sessions.push(session)
      }
      const slotOf = (session: string): number | undefined =>
        linesOf(serving.out(), 'route').findLast(line => String(line['unit']).endsWith(session))?.[
          'slot'
        ] as number | undefined
      const held = (slot: number): string[] => sessions.filter(each => slotOf(each) === slot)
      expect([held(1).length, held(2).length], serving.err().slice(-800)).toEqual([12, 12])
      /** Reads each session in turn until what the workers tell holds: a session read is a session held, and its writer stays for a while. */
      const readUntil = async (
        those: readonly string[],
        holds: () => boolean,
        what: string,
        at = server,
      ) => {
        const deadline = Date.now() + 150_000
        for (let turn = 0; !holds(); turn += 1) {
          if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
          await read(those[turn % those.length] as string, at)
          await both()
        }
      }
      const limitOf = (slot: number): number => samples.at(-1)?.[slot - 1]?.limit ?? 0

      let raised = 0
      await shown(
        readUntil(
          sessions,
          () => (raised = limitOf(1) > SHARE ? 1 : limitOf(2) > SHARE ? 2 : 0) !== 0,
          'one worker to be granted the slot beyond the even shares',
        ),
      )
      const other = raised === 1 ? 2 : 1
      expect([limitOf(raised), limitOf(other)]).toEqual([SHARE + 1, SHARE])

      // A session at rest is let go and goes where the door puts it next: the reads go to the other worker itself.
      const door = await doorTo(socketOf(join(home, 'state'), { role: 'worker', slot: other }))
      await shown(
        readUntil(
          sessions,
          () => limitOf(raised) <= SHARE && limitOf(other) > SHARE,
          'slots to be taken back from the worker at rest and granted to the other',
          door.origin,
        ),
      ).finally(() => door.close())
      const sums = samples.map(([one, two]) => (one?.limit ?? SHARE) + (two?.limit ?? SHARE))
      expect(Math.max(...sums), JSON.stringify(samples.slice(-6))).toBeLessThanOrEqual(TOTAL)
      expect(Math.min(...samples.flat().map(each => each?.limit ?? 5))).toBeGreaterThanOrEqual(5)

      const [working] = held(other)
      const sent = await omne(['send-input', '--session', working ?? '', '--text', '列一下目录'])
      expect(sent.status, sent.stdout + sent.stderr).toBe(0)
      let history = ''
      await until(async () => {
        history = (await read(working ?? '')).stdout
        return /run\.terminal: .* ended: completed/u.test(history)
      }, 'a run on the worker that is at its limit to end')
      expect(history).toContain('todo.md')

      serving.child.stdin?.end()
      expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    },
  )
})
