// @module-tag slow
// A stop that comes while a model call is in flight: the daemon gives its worker the time the call may take.
import { randomBytes } from 'node:crypto'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  DEFAULT_DRAIN_DEADLINE_MS,
  DEFAULT_SHUTDOWN_DEADLINE_MS,
} from '../../src/local/operator-defaults.ts'
import { freePort, killTree, releaseAskingNobody, runOmne, serverBin } from '../r9/support.ts'
import { inOwnTerminal } from '../support/own-terminal.ts'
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

/** The supervisor of the release over the serve of the lab, which answers the model by a script. */
const supervisor = join(root, 'supervise.mjs')
writeFileSync(
  supervisor,
  `import { superviseCommand } from ${JSON.stringify(pathToFileURL(join(dirname(serverBin), 'local', 'supervise-command.js')).href)}
process.exitCode = await superviseCommand(process.argv.slice(2), ${JSON.stringify(labBin)})
`,
)
type How = 'plain' | 'terminal' | 'supervised' | 'supervised in a terminal'

function lab(home: string, args: readonly string[], input?: string, how: How = 'plain') {
  const env = {
    PATH: process.env['PATH'] ?? '',
    HOME: root,
    USERPROFILE: root,
    OMNE_SERVER_HOME: home,
    NO_COLOR: '1',
  }
  const own = { cwd: root, env }
  const command = how.startsWith('supervised') ? [supervisor, ...args.slice(1)] : [labBin, ...args]
  const terminal = how.endsWith('terminal')
    ? inOwnTerminal([process.execPath, ...command], own)
    : undefined
  const child =
    terminal?.child ?? spawn(process.execPath, command, { ...own, stdio: ['pipe', 'pipe', 'pipe'] })
  started.push(child)
  let out = ''
  let err = ''
  child.stdout?.setEncoding('utf8').on('data', (chunk: string) => (out += chunk))
  child.stderr?.setEncoding('utf8').on('data', (chunk: string) => (err += chunk))
  child.stdin?.on('error', () => {})
  if (input !== undefined) child.stdin?.end(input)
  const ended = terminal?.ended ?? new Promise<number | null>(resolve => child.on('close', resolve))
  const lines = (kind: string) =>
    out
      .split('\n')
      .slice(0, -1)
      .filter(line => line.startsWith('{'))
      .map(line => JSON.parse(line) as Record<string, unknown>)
      .filter(line => line['kind'] === kind)
  /** What a person reads: in a terminal both streams come as one. */
  const told = () => `${out}${err}`
  const type = (text: string) => terminal?.type(text)
  return { child, ended, lines, err: () => err, told, type }
}

type Serving = ReturnType<typeof lab>
const pidOf = (serving: Serving, slot: number): number =>
  Number(
    ['startup-result', 'child-started']
      .flatMap(kind => serving.lines(kind))
      .flatMap(line => [line, ...((line['children'] as Record<string, unknown>[]) ?? [])])
      .find(each => each['slot'] === slot && each['pid'] !== undefined)?.['pid'],
  )

const storageOf = (serving: Serving): number =>
  Number(
    serving
      .lines('startup-result')
      .flatMap(line => (line['children'] as Record<string, unknown>[]) ?? [])
      .find(each => each['role'] === 'storage')?.['pid'],
  )
const isThere = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** The three children in the order they were gone, looked for by their own process ids. */
async function leftInOrder(serving: Serving): Promise<readonly string[]> {
  const pids = { storage: storageOf(serving), one: pidOf(serving, 1), two: pidOf(serving, 2) }
  const order: string[] = []
  // Looked at often: the last of them go a few hundredths of a second apart.
  for (const until = performance.now() + 120_000; order.length < 3;) {
    for (const [name, pid] of Object.entries(pids))
      if (!order.includes(name) && !isThere(pid)) order.push(name)
    if (performance.now() > until) throw new Error(`still there, gone are: ${order.join(', ')}`)
    await new Promise(done => setTimeout(done, 5))
  }
  return order
}
const ENDED_AFTER_RESTART = /run\.terminal: .* ended: (\w+)/u

/** A daemon of two slots, both up, and a session that waits for the model. */
async function asking(name: string, how: How = 'plain') {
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
  const serve = async (as: How = 'plain') => {
    const files = ['--distribution', distribution, '--model-script', script]
    const closing = as === 'plain' ? ['--stop-on-stdin-close'] : []
    const serving = lab(home, ['serve', ...files, ...closing], undefined, as)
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
  const serving = await serve(how)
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

const CTRL_C = '\x03'
const WAITS = 'serve: waiting for 1 model call(s) in flight to end, at most 120 s; stop again'

describe
  .skipIf(process.platform === 'win32')
  .each(['terminal', 'supervised in a terminal'] as const)(
  'Ctrl-C in a terminal, which reaches every process at once: %s',
  how => {
    it(
      'pressed once, the call is waited for, and the storage service leaves last',
      { timeout: 300_000 },
      async () => {
        const { serving, serve, omne, session } = await asking(`once-${String(how.length)}`, how)
        serving.type(CTRL_C)
        expect((await leftInOrder(serving)).at(-1)).toBe('storage')
        expect(await serving.ended, serving.told().slice(-3000)).toBe(0)
        expect(serving.told()).toContain(WAITS)
        expect(serving.told()).not.toContain('stop requested again')
        const second = await serve()
        const history = await pollUntil(
          'the run to end',
          async () => (await omne('read-history', '--session', session)).stdout,
          text => ENDED_AFTER_RESTART.test(text),
        )
        expect(ENDED_AFTER_RESTART.exec(history)?.[1]).toBe('completed')
        expect(history).toContain(ANSWER)
        second.child.stdin?.end()
        expect(await second.ended, second.err().slice(-2000)).toBe(0)
      },
    )

    it(
      'pressed again, nobody waits: the order stays, the report is written, and the next start goes on',
      { timeout: 300_000 },
      async () => {
        const { serving, serve, omne, session } = await asking(`twice-${String(how.length)}`, how)
        serving.type(CTRL_C)
        await pollUntil(
          'the person to be told',
          async () => serving.told(),
          said => said.includes(WAITS),
        )
        const pressed = performance.now()
        serving.type(CTRL_C)
        serving.type(CTRL_C)
        expect((await leftInOrder(serving)).at(-1)).toBe('storage')
        expect(await serving.ended, serving.told().slice(-3000)).toBe(5)
        expect(performance.now() - pressed).toBeLessThan(DEFAULT_SHUTDOWN_DEADLINE_MS)
        const report = JSON.stringify(serving.lines('shutdown-result').at(-1))
        expect(report).toContain(
          '1 model call(s) or result push(es) still ran when the drain was called off',
        )
        const second = await serve()
        const history = await pollUntil(
          'the run to end',
          async () => (await omne('read-history', '--session', session)).stdout,
          text => ENDED_AFTER_RESTART.test(text),
        )
        expect(ENDED_AFTER_RESTART.exec(history)?.[1]).toBe('failed')
        expect(second.lines('lab-step')).toEqual([])
        second.child.stdin?.end()
        expect(await second.ended, second.err().slice(-2000)).toBe(0)
      },
    )
  },
)

it.skipIf(process.platform === 'win32')(
  'no child outlives a daemon that was killed while a call was waited for',
  { timeout: 300_000 },
  async () => {
    const { serving, serve } = await asking('orphans')
    serving.child.stdin?.end()
    await pollUntil(
      'the call to be waited for',
      async () => serving.told(),
      said => said.includes(WAITS),
    )
    const killed = performance.now()
    serving.child.kill('SIGKILL')
    await leftInOrder(serving)
    expect(performance.now() - killed).toBeLessThan(DEFAULT_SHUTDOWN_DEADLINE_MS)
    const second = await serve()
    second.child.stdin?.end()
    expect(await second.ended, second.err().slice(-2000)).toBe(0)
  },
)

/** The group a process leads or is led in, asked of the system. */
const groupOf = (pid: number): number =>
  Number(spawnSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim())

describe.skipIf(process.platform === 'win32')('SIGTERM, as a service manager sends it', () => {
  it(
    'to every process at once: the call is waited for, and the storage service leaves last',
    { timeout: 300_000 },
    async () => {
      const { serving, serve, omne, session } = await asking('group', 'terminal')
      const group = groupOf(storageOf(serving))
      expect(group).toBeGreaterThan(1)
      expect(group).not.toBe(groupOf(process.pid))
      process.kill(-group, 'SIGTERM')
      expect((await leftInOrder(serving)).at(-1)).toBe('storage')
      expect(await serving.ended, serving.told().slice(-3000)).toBe(0)
      const second = await serve()
      const history = await pollUntil(
        'the run to end',
        async () => (await omne('read-history', '--session', session)).stdout,
        text => ENDED_AFTER_RESTART.test(text),
      )
      expect(history).toContain(ANSWER)
      second.child.stdin?.end()
      expect(await second.ended, second.err().slice(-2000)).toBe(0)
    },
  )

  it(
    'twice to the supervisor alone: the second is passed on, and serve does not wait',
    { timeout: 300_000 },
    async () => {
      const { serving } = await asking('told-twice', 'supervised')
      serving.child.kill('SIGTERM')
      await pollUntil(
        'the person to be told',
        async () => serving.told(),
        said => said.includes(WAITS),
      )
      const again = performance.now()
      serving.child.kill('SIGTERM')
      expect((await leftInOrder(serving)).at(-1)).toBe('storage')
      expect(await serving.ended, serving.told().slice(-3000)).toBe(5)
      expect(performance.now() - again).toBeLessThan(DEFAULT_SHUTDOWN_DEADLINE_MS)
      expect(serving.told()).toContain('the calls in flight are not waited for')
      expect(JSON.stringify(serving.lines('shutdown-result').at(-1))).toContain(
        'the drain was called off',
      )
    },
  )
})
