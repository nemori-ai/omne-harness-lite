// @module-tag slow
// What becomes of a session at rest: one whose worker is full is moved for the next thing it is told: over the lab server, with a first
// round of several calls at once and one in the background behind it, everything it had is there on the other worker; one that somebody
// watches stays, though its writer rests, until a call has it moved.
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  distributionPath,
  freePort,
  killTree,
  runOmne,
  savedTenant,
  serverBin,
} from '../r9/support.ts'
import { savedClients, sessionRef, tenantOf } from '../support/protocol-clients.ts'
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

async function serving(name: string) {
  const home = join(root, `home-${name}`)
  const workspace = join(root, `workspace-${name}`)
  mkdirSync(workspace, { recursive: true })
  const script = join(root, `script-${name}.json`)
  writeFileSync(script, JSON.stringify(SCRIPT))
  const distribution = join(root, `two-${name}.distribution.json`)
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
  const cli = join(root, `omne-${name}`)
  const omne = (args: readonly string[]) =>
    runOmne({
      args,
      home: cli,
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
  const over = (lines: readonly string[]): number =>
    lines.filter(line => /run\.terminal: .* ended: completed/u.test(line)).length
  /** A round of the session ended and nothing followed for a while: the command in the background came back too,
   *  within that round or in one of its own. */
  const quiet = async (session: string): Promise<readonly string[]> => {
    let last: readonly string[] = []
    let since = Date.now()
    await until(async () => {
      const lines = await history(session)
      if (lines.length !== last.length) since = Date.now()
      last = lines
      const ended = /run\.terminal: .* ended: completed/u.test(lines.at(-1) ?? '')
      return ended && Date.now() - since > 4_000
    }, 'the session to be at rest')
    return last
  }
  /** Two sessions that run for as long as the test does, on the worker they were made on: it is full. */
  const fill = async (sessions: readonly string[]): Promise<void> => {
    for (const each of sessions) await send(each, '占住')
    await until(async () => {
      const histories = await Promise.all(sessions.map(history))
      return histories.every(lines => lines.some(line => line.includes('call.bound')))
    }, 'both others to run on the first worker')
  }
  const watch = (session: string) => {
    const { session: client } = savedClients(port, cli)
    const seen: string[] = []
    const ends: unknown[] = []
    const stop = new AbortController()
    const frames = client.observe['observe-session'](
      { tenant: tenantOf(savedTenant(cli)), session: sessionRef(session) },
      { signal: stop.signal },
    )
    void (async () => {
      for (;;) {
        const next = await frames.next()
        if (next.done === true) return void ends.push(next.value)
        seen.push(next.value.kind)
      }
    })()
    return { seen, ends, close: () => stop.abort() }
  }
  const writersOf = async (): Promise<Readonly<{ opened: number; idled: number }>> => {
    const before = linesOf(server.out(), 'lab-storage').length
    server.child.stdin?.write('readings\n')
    await until(() => linesOf(server.out(), 'lab-storage').length > before, 'the readings')
    const line = linesOf(server.out(), 'lab-storage').at(-1) as unknown as {
      storage: { writers?: readonly { domain: string; opened: number; idled: number }[] }
    }
    const own = (line.storage.writers ?? []).filter(each => each.domain.startsWith('session/'))
    return {
      opened: own.reduce((sum, each) => sum + each.opened, 0),
      idled: own.reduce((sum, each) => sum + each.idled, 0),
    }
  }
  return { server, open, send, history, slotOf, over, quiet, fill, watch, writersOf }
}

describe('a session at rest whose worker is full', () => {
  it(
    'is moved for its next input, and goes on there with everything it had',
    { tags: ['slow'], timeout: 400_000 },
    async () => {
      const { server, open, send, slotOf, over, quiet, fill } = await serving('moves')
      const [moved, first, second] = [await open(), await open(), await open()]
      expect([slotOf(moved), slotOf(first), slotOf(second)]).toEqual([1, 1, 1])
      await send(moved, '第一件')
      const before = await quiet(moved)
      await fill([first, second])
      expect([slotOf(first), slotOf(second)]).toEqual([1, 1])
      expect(slotOf(moved)).toBe(1)

      await send(moved, '第二件')
      expect(slotOf(moved)).toBe(2)
      const after = await quiet(moved)
      expect(after.slice(0, before.length)).toEqual(before)
      expect(over(after)).toBe(over(before) + 1)
      expect([slotOf(first), slotOf(second)]).toEqual([1, 1])
      expect(server.err()).not.toMatch(/epoch_not_current/u)
      server.child.stdin?.end()
      expect(await server.ended, server.err().slice(-2000)).toBe(0)
    },
  )

  it(
    'is not let go while somebody watches it, though its writer rests; asked to make room it goes, and is watched again where it went',
    { tags: ['slow'], timeout: 400_000 },
    async () => {
      const { server, open, send, slotOf, over, quiet, fill, watch, writersOf } =
        await serving('watched')
      const [watched, first, second] = [await open(), await open(), await open()]
      const eyes = watch(watched)
      await send(watched, '第一件')
      const before = await quiet(watched)
      // Three times as long as a writer idles.
      await new Promise(done => setTimeout(done, 95_000))
      expect(eyes.ends).toEqual([])
      expect((await writersOf()).idled).toBeGreaterThanOrEqual(1)
      expect((await writersOf()).opened).toBeLessThanOrEqual(5)
      expect(eyes.seen.length).toBeGreaterThan(0)

      await fill([first, second])
      await send(watched, '第二件')
      expect(slotOf(watched)).toBe(2)
      await until(() => eyes.ends.length > 0, 'the watching to end on the first worker')
      expect(eyes.ends).toEqual([{ kind: 'ended', reason: 'unavailable' }])
      const again = watch(watched)
      expect(over(await quiet(watched))).toBe(over(before) + 1)
      await until(() => again.seen.includes('state'), 'the session to be seen on the other worker')
      expect(again.ends).toEqual([])
      again.close()
      server.child.stdin?.end()
      expect(await server.ended, server.err().slice(-2000)).toBe(0)
    },
  )
})
