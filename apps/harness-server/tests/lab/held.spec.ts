// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, expect, it } from 'vitest'
import { distributionPath, freePort, killTree, runOmne, serverBin } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'
import { HELD_FOR_A_SESSION } from './held-for-a-session.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const probe = fileURLToPath(new URL('../fixtures/held-by-line.mjs', import.meta.url))
const root = realpathSync(mkdtempSync(join(tmpdir(), 'lab-held-')))
prepareKeychain(root)
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

/** Fewer than the sessions of one batch: what only a warm session keeps is let go before the next reading. */
const WARM_SESSIONS = 2
const BATCH = 6
/** A session that is over rests after a while of the clock of the lab: this fast, for this long, all of a batch do. */
const SPEED = 60
const REST_MS = 6_000
/** The first batches fill what is bounded by a count of its own; the last ones are compared. */
const FILLING = 6
const COMPARED = 2

const WORDS = '把待办整理一下'
const SCRIPT = {
  steps: [
    {
      when: { has: [WORDS], lacks: ['call_held_list'] },
      call: [
        {
          id: 'call_held_list',
          tool: 'Files',
          arguments: { command: 'list', params: { path: '.' } },
        },
        {
          id: 'call_held_echo',
          tool: 'Shell',
          arguments: { command: 'execute', intent: 'say done', params: { script: 'echo done' } },
        },
      ],
    },
    { when: { has: [WORDS, 'call_held_list'] }, say: '整理好了。' },
  ],
}

type Held = Readonly<Record<string, number>>

function distribution(): string {
  const release = JSON.parse(readFileSync(distributionPath, 'utf8')) as {
    rows: readonly Readonly<{ id: string; config?: object }>[]
  }
  const rows = release.rows.map(row =>
    row.id === 'session-storage'
      ? { ...row, config: { ...row.config, warmSessions: WARM_SESSIONS } }
      : row,
  )
  const file = join(root, 'distribution.json')
  writeFileSync(file, JSON.stringify({ ...release, rows, workers: 1 }))
  return file
}

async function until(holds: () => boolean | Promise<boolean>, what: string, ms = 60_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return
    await new Promise(done => setTimeout(done, 100))
  }
  throw new Error(`timed out waiting for ${what}`)
}

function lab(args: readonly string[], input?: string) {
  const child = spawn(process.execPath, [labBin, ...args], {
    cwd: root,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: root,
      USERPROFILE: root,
      OMNE_SERVER_HOME: join(root, 'home'),
      OMNE_HELD_DIR: root,
      NODE_OPTIONS: `--import=${probe}`,
      NO_COLOR: '1',
    },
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

/** What the worker holds by the function that made it, once everything nobody reaches is collected. */
async function heldNow(word: string): Promise<Held> {
  const file = join(root, 'held.jsonl')
  writeFileSync(join(root, 'ask'), word)
  const said = () =>
    (existsSync(file) ? readFileSync(file, 'utf8') : '')
      .split('\n')
      .filter(line => line !== '')
      .map(line => JSON.parse(line) as Readonly<{ word: string; role: string; held: Held }>)
      .find(line => line.word === word && line.role === 'worker')
  await until(() => said() !== undefined, 'the worker to say what it holds')
  return said()!.held
}

it(
  'a worker holds nothing more for each session whose work is over than what is registered here',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const workspace = join(root, 'workspace')
    mkdirSync(workspace)
    writeFileSync(join(workspace, 'todo.md'), '- 买菜\n')
    const script = join(root, 'script.json')
    writeFileSync(script, JSON.stringify(SCRIPT))
    const port = await freePort()
    const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
    const setup = lab(['setup', '--port', String(port), '--workspace', workspace], `${key}\n`)
    expect(await setup.ended, setup.err()).toBe(0)
    const serving = lab([
      'serve',
      '--distribution',
      distribution(),
      '--stop-on-stdin-close',
      '--no-step-readings',
      '--model-script',
      script,
    ])
    await until(() => serving.out().includes('"accepting":true'), 'the lab to accept', 120_000)

    const credential = `pw-${randomBytes(8).toString('hex')}`
    const omne = (...args: readonly string[]) =>
      runOmne({
        args,
        home: join(root, 'omne'),
        server: `http://127.0.0.1:${String(port)}`,
        cwd: root,
        credential,
      })
    for (const step of ['register', 'login'])
      expect((await omne(step, '--login-identifier', 'lab')).status).toBe(0)
    const work = async (): Promise<void> => {
      const created = await omne('create-session', '--definition', 'coding')
      const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
      expect(session, created.stdout + created.stderr).not.toBe('')
      expect((await omne('send-input', '--session', session, '--text', WORDS)).status).toBe(0)
      await until(
        async () =>
          /run\.terminal: .* ended: completed/u.test(
            (await omne('read-history', '--session', session)).stdout,
          ),
        'the run to end',
      )
    }
    const batches = async (count: number): Promise<void> => {
      for (let at = 0; at < count * BATCH; at += 1) await work()
    }

    const heldAtRest = async (word: string): Promise<Held> => {
      serving.child.stdin?.write(`speed ${String(SPEED)}\n`)
      await new Promise(done => setTimeout(done, REST_MS))
      serving.child.stdin?.write('speed 1\n')
      return heldNow(word)
    }

    await batches(FILLING)
    const readings = [await heldAtRest('0')]
    for (let batch = 1; batch <= COMPARED; batch += 1) {
      await batches(1)
      readings.push(await heldAtRest(String(batch)))
    }
    const [first, last] = [readings[0]!, readings.at(-1)!]
    const grown = Object.keys(last)
      .filter(place =>
        readings.every(
          (held, at) => at === 0 || (held[place] ?? 0) - (readings[at - 1]![place] ?? 0) >= BATCH,
        ),
      )
      .map(
        place =>
          [
            place,
            Math.round(((last[place] ?? 0) - (first[place] ?? 0)) / (BATCH * COMPARED)),
          ] as const,
      )
      .sort(([a], [b]) => (a < b ? -1 : 1))
    if (process.env['OMNE_HELD_PRINT'] !== undefined)
      console.log(JSON.stringify(Object.fromEntries(grown), null, 2))
    const more = grown.filter(([place, count]) => count > (HELD_FOR_A_SESSION[place] ?? 0))
    expect(
      more,
      `每多一个会话就多留下的：还掉它，或照横切概念「进程替工作持有的东西」登记。${JSON.stringify(more)}`,
    ).toEqual([])

    serving.child.stdin?.end()
    expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
  },
)
