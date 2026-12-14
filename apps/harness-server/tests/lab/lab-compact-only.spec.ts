// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { freePort, killTree, runOmne, serverBin, testDistribution } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join(tmpdir(), 'lab-compact-only-')))
prepareKeychain(root)
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

const MODEL = 'anthropic/claude-haiku-5.5'
const key = () => ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')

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

async function until<T>(read: () => Promise<T | undefined>, what: string, ms = 60_000): Promise<T> {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const value = await read()
    if (value !== undefined) return value
    await new Promise(done => setTimeout(done, 200))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const endings = (history: string): readonly string[] =>
  [...history.matchAll(/^#[0-9]+ run\.terminal: .* ended: ([a-z]+)/gmu)].map(
    match => match[1] ?? '',
  )

// The history of a run that only compacts ends with the reply of the model, and this model takes no request that
// ends so: its preparation is measured as unfinished, the run ends well, and the words after it are answered.
it(
  'on a model that takes no request ending with its own reply, /compact typed while no run goes on ends a run well',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const home = join(root, 'home')
    const workspace = join(root, 'workspace')
    mkdirSync(workspace, { recursive: true })
    const script = join(root, 'script.json')
    writeFileSync(script, JSON.stringify({ steps: [{ when: {}, say: 'plain answer' }] }))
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
        testDistribution(home),
        '--stop-on-stdin-close',
        '--model-script',
        script,
      ],
      home,
    )
    await until(
      async () => (serving.out().includes('"accepting":true') ? true : undefined),
      'the lab to accept',
      120_000,
    )
    const omne = (args: readonly string[], credential?: string) =>
      runOmne({
        args,
        home: join(root, 'omne'),
        server: `http://127.0.0.1:${String(port)}`,
        cwd: root,
        ...(credential === undefined ? {} : { credential }),
      })
    const credential = `pw-${randomBytes(8).toString('hex')}`
    for (const step of ['register', 'login'])
      expect((await omne([step, '--login-identifier', 'lab'], credential)).status).toBe(0)
    const created = await omne(['create-session', '--definition', 'coding', '--model', MODEL])
    const session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
    expect(session, created.stdout + created.stderr).not.toBe('')
    const ended = (runs: number) =>
      until(
        async () => {
          const history = (await omne(['read-history', '--session', session])).stdout
          return endings(history).length >= runs ? endings(history) : undefined
        },
        `run ${String(runs)} to end`,
      )

    for (const [at, text] of ['first words', '/compact', 'words after it'].entries()) {
      const sent = await omne(['send-input', '--session', session, '--text', text])
      expect(sent.status, sent.stdout + sent.stderr).toBe(0)
      expect(await ended(at + 1)).toEqual(Array.from({ length: at + 1 }, () => 'completed'))
    }

    serving.child.stdin?.end()
    expect(await serving.ended, serving.err()).toBe(0)
  },
)
