// @module-tag slow
// A stop that comes while a model call is in flight: the daemon gives its worker the time the call may take.
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import {
  DEFAULT_DRAIN_DEADLINE_MS,
  DEFAULT_SHUTDOWN_DEADLINE_MS,
} from '../../src/local/operator-defaults.ts'
import { freePort, killTree, releaseAskingNobody, runOmne, serverBin } from '../r9/support.ts'
import { pollUntil } from '../support/release-tree.ts'
import { startSlots } from '../support/lab-placement.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join('/tmp', 'lab-drain-')))
prepareKeychain(root)
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

const WORDS = '想久一点再说'
const ANSWER = '想好了。'
/** Well past the time a stop has of its own, and the processes end after it. */
const THINKS_MS = DEFAULT_SHUTDOWN_DEADLINE_MS * 2

function lab(home: string, args: readonly string[], input?: string) {
  const child = spawn(process.execPath, [labBin, ...args], {
    cwd: root,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: root,
      USERPROFILE: root,
      OMNE_SERVER_HOME: home,
      NO_COLOR: '1',
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  started.push(child)
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (err += chunk))
  child.stdin.on('error', () => {})
  if (input !== undefined) child.stdin.end(input)
  const ended = new Promise<number | null>(resolve => child.on('close', resolve))
  const lines = (kind: string) =>
    out
      .split('\n')
      .filter(line => line.startsWith('{'))
      .map(line => JSON.parse(line) as Record<string, unknown>)
      .filter(line => line['kind'] === kind)
  return { child, ended, lines, err: () => err }
}

type Serving = ReturnType<typeof lab>
const pidOf = (serving: Serving, slot: number): number =>
  Number(
    ['startup-result', 'child-started']
      .flatMap(kind => serving.lines(kind))
      .flatMap(line => [line, ...((line['children'] as Record<string, unknown>[]) ?? [])])
      .find(each => each['slot'] === slot && each['pid'] !== undefined)?.['pid'],
  )

/** A daemon of two slots, both up, and a session that waits for the model. */
async function asking(name: string) {
  const at = join(root, name)
  const workspace = join(at, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const script = join(at, 'script.json')
  const steps = [{ when: { has: [WORDS] }, say: ANSWER, delayMs: THINKS_MS }]
  writeFileSync(script, JSON.stringify({ steps }))
  const distribution = join(at, 'distribution.json')
  writeFileSync(distribution, JSON.stringify({ ...(releaseAskingNobody() as object), workers: 2 }))
  const port = await freePort()
  const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
  const home = join(at, 'home')
  const setup = lab(home, ['setup', '--port', String(port), '--workspace', workspace], `${key}\n`)
  expect(await setup.ended, setup.err()).toBe(0)
  const serve = async () => {
    const files = ['--distribution', distribution, '--model-script', script]
    const serving = lab(home, ['serve', ...files, '--stop-on-stdin-close'])
    await pollUntil(
      'the daemon to accept',
      async () => serving.lines('startup-result'),
      lines => lines.some(line => line['accepting'] === true),
    )
    return serving
  }
  const server = `http://127.0.0.1:${String(port)}`
  const credential = `pw-${randomBytes(8).toString('hex')}`
  const omne = (...args: string[]) =>
    runOmne({ args, home: join(at, 'omne'), server, cwd: root, credential })
  const serving = await serve()
  await startSlots(server, [1, 2])
  for (const step of ['register', 'login'])
    expect((await omne(step, '--login-identifier', 'lab')).status).toBe(0)
  const created = await omne('create-session', '--definition', 'general-purpose')
  const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
  expect(session, created.stdout + created.stderr).not.toBe('')
  expect((await omne('send-input', '--session', session, '--text', WORDS)).status).toBe(0)
  await pollUntil(
    'the model to be asked',
    async () => serving.lines('lab-step'),
    lines => lines.length > 0,
  )
  return { serving, serve, omne, session }
}

it(
  'the model call is answered and kept, no worker is killed, and the stop is settled',
  { timeout: 300_000 },
  async () => {
    const { serving, serve, omne, session } = await asking('drained')
    serving.child.stdin?.end()
    expect(await serving.ended, serving.err().slice(-2000)).toBe(0)
    expect(serving.lines('shutdown-result').at(-1)).toMatchObject({ overall: 'settled' })

    const second = await serve()
    const history = await pollUntil(
      'the run to end',
      async () => (await omne('read-history', '--session', session)).stdout,
      text => /run\.terminal: /u.test(text),
    )
    expect(history).toContain(ANSWER)
    expect(history).toMatch(/run\.terminal: .* ended: completed/u)
    expect(second.lines('lab-step')).toEqual([])
    second.child.stdin?.end()
    expect(await second.ended, second.err().slice(-2000)).toBe(0)
  },
)

it(
  'a worker that answers no more is killed by the heartbeat, long before the time of a drain is over',
  { timeout: 300_000 },
  async () => {
    const { serving } = await asking('stuck')
    const pid = pidOf(serving, 2)
    expect(pid).toBeGreaterThan(0)
    process.kill(pid, 'SIGSTOP')
    const began = performance.now()
    serving.child.stdin?.end()
    expect(await serving.ended, serving.err().slice(-2000)).toBe(5)
    expect(performance.now() - began).toBeLessThan(DEFAULT_DRAIN_DEADLINE_MS)
    expect(serving.err()).toContain('worker 2 stopped answering; killing it')
  },
)
