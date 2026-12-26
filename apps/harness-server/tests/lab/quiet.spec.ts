// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { freePort, killTree, runOmne, serverBin, testDistribution } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join(tmpdir(), 'lab-quiet-')))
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

type Readings = Readonly<{
  reads: readonly Readonly<{ domain: string; handler: string; read: number }>[]
  participants: readonly Readonly<{ domain: string; participant: string; committed: number }>[]
}>
type Line = Readonly<Record<string, unknown>> & Readonly<{ kind?: string; storage?: Readings }>

const linesOf = (out: string, kind: string): Line[] =>
  out
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Line)
    .filter(line => line.kind === kind)

const domainOf = (name: string): string => name.replace(/^tenant\/.*$/u, 'tenant')

function counted(readings: Readings | undefined): ReadonlyMap<string, number> {
  const counts = new Map<string, number>()
  const add = (name: string, count: number) => counts.set(name, (counts.get(name) ?? 0) + count)
  for (const item of readings?.reads ?? [])
    add(`read ${domainOf(item.domain)} ${item.handler}`, item.read)
  for (const item of readings?.participants ?? [])
    add(`commit ${domainOf(item.domain)} ${item.participant}`, item.committed)
  return counts
}

const SPEED = 60
/** Both pass the hour, so a source that comes hourly falls in the window. The settle also outlasts the one piece of work the round leaves for later: its tool call record is removed a minute of the host clock after the result was delivered. */
const SETTLE_MINUTES = 75
const WINDOW_MINUTES = 75
const realMs = (minutes: number): number => (minutes * 60_000) / SPEED

/** What still moves on a quiet instance, under the driver that moves it. Nothing does: a source found moving is fixed, not listed. */
const STILL_MOVING: Readonly<Record<string, readonly string[]>> = {}

const WORDS = '把待办整理一下'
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

describe('a quiet instance leaves its storage alone', () => {
  it.each([1, 2])(
    'reads and commits nothing over an hour and a quarter with %i worker(s), once a round with a tool call ended as long ago and nothing was asked since',
    { tags: ['slow'], timeout: 300_000 },
    async workers => {
      const home = join(root, `home-w${String(workers)}`)
      const workspace = join(root, `workspace-w${String(workers)}`)
      mkdirSync(workspace, { recursive: true })
      writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
      const script = join(root, `script-w${String(workers)}.json`)
      writeFileSync(script, JSON.stringify(SCRIPT))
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
          testDistribution(home, workers),
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        home,
      )
      await until(() => serving.out().includes('"accepting":true'), 'the lab to accept', 120_000)
      expect(linesOf(serving.out(), 'startup-result')[0]).toMatchObject({
        profile: 'daemon',
        workers,
      })
      const omne = (args: readonly string[], credential?: string) =>
        runOmne({
          args,
          home: join(root, `omne-w${String(workers)}`),
          server: `http://127.0.0.1:${String(port)}`,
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
      await until(async () => {
        const history = (await omne(['read-history', '--session', session])).stdout
        return /run\.terminal: .* ended: completed/u.test(history)
      }, 'the run to end')

      const readings = async (): Promise<ReadonlyMap<string, number>> => {
        const before = linesOf(serving.out(), 'lab-storage').length
        serving.child.stdin?.write('readings\n')
        await until(
          () => linesOf(serving.out(), 'lab-storage').length > before,
          'the readings line',
        )
        const line = linesOf(serving.out(), 'lab-storage')[before]
        expect(line?.['ok']).toBe(true)
        return counted(line?.storage)
      }
      const busy = await readings()
      expect([...busy.values()].reduce((sum, count) => sum + count, 0)).toBeGreaterThan(0)

      serving.child.stdin?.write(`speed ${String(SPEED)}\n`)
      await new Promise(done => setTimeout(done, realMs(SETTLE_MINUTES)))
      const settled = await readings()
      await new Promise(done => setTimeout(done, realMs(WINDOW_MINUTES)))
      const after = await readings()

      const counts = [...after]
        .map(([name, count]) => [name, count - (settled.get(name) ?? 0)] as const)
        .filter(([, count]) => count !== 0)
      const moved = counts.map(([name]) => name).sort()
      expect(moved, JSON.stringify(counts)).toEqual(Object.values(STILL_MOVING).flat().sort())

      serving.child.stdin?.end()
      expect(await serving.ended, serving.err()).toBe(0)
    },
  )
})
