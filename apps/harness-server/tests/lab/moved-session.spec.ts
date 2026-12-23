// @module-tag slow
// A session at rest whose worker is full is moved for the next thing it is told: over the lab server, with a first
// round of several calls at once and one in the background behind it, everything it had is there on the other worker.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { distributionPath, freePort, killTree, runOmne, serverBin } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join('/tmp', 'moved-session-')))
prepareKeychain(root)
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

const files = (command: string, params: object) => ({
  tool: 'Files',
  arguments: { command, params },
})
const shell = (script: string, params: object = {}) => ({
  tool: 'Shell',
  arguments: { command: 'execute', intent: 'a step of the test', params: { script, ...params } },
})
const FIRST = ['call_one_list', 'call_one_write', 'call_one_back'] as const
/** The second answer is given only to a request that still carries every call of the first round and what came of them. */
const SCRIPT = {
  steps: [
    {
      when: { has: ['第二件', ...FIRST, 'back-is-done', 'call_two_read', 'one note'] },
      say: '第二件做完了。',
    },
    {
      when: { has: ['第二件', ...FIRST, 'back-is-done'], lacks: ['call_two_read'] },
      call: [{ id: 'call_two_read', ...files('read', { path: 'note.md' }) }],
    },
    { when: { has: ['第一件', ...FIRST] }, say: '第一件做完了。' },
    {
      when: { has: ['第一件'], lacks: ['call_one_list'] },
      call: [
        { id: FIRST[0], ...files('list', { path: '.' }) },
        { id: FIRST[1], ...files('write', { path: 'note.md', content: 'one note\n' }) },
        { id: FIRST[2], ...shell('sleep 1; echo back-is-done', { run_in_background: true }) },
      ],
    },
    ...Array.from({ length: 20 }, (_, at) => ({
      when: {
        has: at === 0 ? ['占住'] : ['占住', `call_hold_${String(at)}`],
        lacks: [`call_hold_${String(at + 1)}`],
      },
      call: [{ id: `call_hold_${String(at + 1)}`, ...shell('sleep 20') }],
    })),
  ],
}

type Line = Readonly<Record<string, unknown>>
const linesOf = (out: string, kind: string): Line[] =>
  out
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Line)
    .filter(line => line['kind'] === kind)

async function until(holds: () => boolean | Promise<boolean>, what: string, ms = 90_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return
    await new Promise(done => setTimeout(done, 200))
  }
  throw new Error(`timed out waiting for ${what}`)
}

function lab(args: readonly string[], serverHome: string, input?: string) {
  const child = spawn(process.execPath, [labBin, ...args], {
    cwd: root,
    env: {
      PATH: process.env['PATH'] ?? '',
      HOME: root,
      USERPROFILE: root,
      OMNE_SERVER_HOME: serverHome,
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

async function serving() {
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  mkdirSync(workspace, { recursive: true })
  const script = join(root, 'script.json')
  writeFileSync(script, JSON.stringify(SCRIPT))
  const distribution = join(root, 'two.distribution.json')
  const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
  writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2 }))
  const port = await freePort()
  const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
  const setup = lab(['setup', '--port', String(port), '--workspace', workspace], home, `${key}\n`)
  expect(await setup.ended, setup.err()).toBe(0)
  const server = lab(
    ['serve', '--distribution', distribution, '--stop-on-stdin-close', '--model-script', script],
    home,
  )
  await until(
    () => linesOf(server.out(), 'startup-result').some(line => line['accepting'] === true),
    'the lab daemon to accept',
    120_000,
  )
  const credential = `pw-${randomBytes(8).toString('hex')}`
  const omne = (args: readonly string[]) =>
    runOmne({
      args,
      home: join(root, 'omne'),
      server: `http://127.0.0.1:${String(port)}`,
      cwd: root,
      credential,
    })
  for (const step of ['register', 'login'])
    expect((await omne([step, '--login-identifier', 'mover'])).status).toBe(0)
  const open = async (): Promise<string> => {
    const created = await omne(['create-session', '--definition', 'coding'])
    const session = (created.result?.['body'] as { session?: string } | undefined)?.session
    if (session === undefined) throw new Error(created.stdout + created.stderr)
    return session
  }
  const send = async (session: string, text: string): Promise<void> => {
    const sent = await omne(['send-input', '--session', session, '--text', text])
    expect(sent.status, sent.stdout + sent.stderr).toBe(0)
  }
  const history = async (session: string): Promise<string[]> =>
    (await omne(['read-history', '--session', session])).stdout
      .split('\n')
      .filter(line => /^#\d+ /u.test(line))
  const slotOf = (session: string): unknown =>
    linesOf(server.out(), 'route').findLast(line => String(line['unit']).endsWith(`/${session}`))?.[
      'slot'
    ]
  return { server, open, send, history, slotOf }
}

describe('a session at rest whose worker is full', () => {
  it(
    'is moved for its next input, and goes on there with everything it had',
    { tags: ['slow'], timeout: 400_000 },
    async () => {
      const { server, open, send, history, slotOf } = await serving()
      const [moved, first, second] = [await open(), await open(), await open()]
      expect([slotOf(moved), slotOf(first), slotOf(second)]).toEqual([1, 1, 1])
      await send(moved, '第一件')
      const over = (lines: readonly string[]): number =>
        lines.filter(line => /run\.terminal: .* ended: completed/u.test(line)).length
      // The command in the background comes back on its own, with a run of its own.
      await until(async () => over(await history(moved)) === 2, 'the first round and what followed')
      for (const each of [first, second]) await send(each, '占住')
      await until(
        async () =>
          (await history(first)).some(line => line.includes('call.bound')) &&
          (await history(second)).some(line => line.includes('call.bound')),
        'both others to run on the first worker',
      )
      expect([slotOf(first), slotOf(second)]).toEqual([1, 1])
      const before = await history(moved)
      expect(slotOf(moved)).toBe(1)

      await send(moved, '第二件')
      expect(slotOf(moved)).toBe(2)
      await until(async () => over(await history(moved)) === 3, 'the round on the other worker')
      const after = await history(moved)
      expect(after.slice(0, before.length)).toEqual(before)
      expect(after.at(-1)).toMatch(/run\.terminal: .* ended: completed/u)
      expect([slotOf(first), slotOf(second)]).toEqual([1, 1])
      expect(server.err()).not.toMatch(/epoch_not_current/u)
      server.child.stdin?.end()
      expect(await server.ended, server.err().slice(-2000)).toBe(0)
    },
  )
})
