// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { distributionPath, freePort, killTree, runOmne, serverBin } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const labBin = join(dirname(serverBin), 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join('/tmp', 'lab-round-')))
prepareKeychain(root)
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

const home = join(root, 'home')
const env: NodeJS.ProcessEnv = {
  PATH: process.env['PATH'] ?? '',
  HOME: root,
  USERPROFILE: root,
  OMNE_SERVER_HOME: home,
  NO_COLOR: '1',
}

function lab(args: readonly string[], input?: string) {
  const child = spawn(process.execPath, [labBin, ...args], {
    cwd: root,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  started.push(child)
  let stdout = ''
  let stderr = ''
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
  child.stdin.on('error', () => {})
  if (input !== undefined) child.stdin.end(input)
  let gone: number | null | undefined
  const ended = new Promise<number | null>(resolve =>
    child.on('close', code => {
      gone = code
      resolve(code)
    }),
  )
  return { child, ended, out: () => stdout, err: () => stderr, gone: () => gone }
}

async function until(holds: () => boolean | Promise<boolean>, what: string, ms = 90_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return
    await new Promise(done => setTimeout(done, 200))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const FIRST = '第一句 round-a'
const SECOND = '第二句 round-b'
const THIRD = '第三句 round-c'
const SCRIPT = {
  steps: [
    { when: { has: [THIRD] }, say: '答第三句。' },
    { when: { has: [SECOND], lacks: [THIRD] }, say: '答第二句。' },
    { when: { has: [FIRST], lacks: [SECOND, THIRD] }, say: '答第一句。' },
  ],
}

type Profile = 'single' | 'daemon'

describe('one state directory under both profiles, back and forth', () => {
  it(
    'a session started under one profile goes on under the other, and back',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const workspace = join(root, 'workspace')
      mkdirSync(workspace, { recursive: true })
      const script = join(root, 'script.json')
      writeFileSync(script, JSON.stringify(SCRIPT))
      const bundled = JSON.parse(readFileSync(distributionPath, 'utf8')) as object
      const port = await freePort()
      const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
      const setup = lab(['setup', '--port', String(port), '--workspace', workspace], `${key}\n`)
      expect(await setup.ended, setup.err()).toBe(0)

      const omne = (args: readonly string[], credential?: string) =>
        runOmne({
          args,
          home: join(root, 'omne'),
          server: `http://127.0.0.1:${String(port)}`,
          cwd: root,
          ...(credential === undefined ? {} : { credential }),
        })
      const completedRuns = async (session: string): Promise<string> => {
        const history = (await omne(['read-history', '--session', session])).stdout
        return history
      }
      const runsEnded = (history: string): number =>
        (history.match(/run\.terminal: .* ended: completed/gu) ?? []).length

      /** Serves under one profile while `during` runs, then stops it and expects a clean end. */
      async function under(profile: Profile, during: () => Promise<void>): Promise<void> {
        const distribution = join(root, `${profile}.distribution.json`)
        writeFileSync(distribution, JSON.stringify({ ...bundled, profile }))
        const serving = lab([
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ])
        await until(() => {
          if (serving.gone() !== undefined)
            throw new Error(
              `${profile} ended with ${String(serving.gone())}: ${serving.err().slice(-2000)}`,
            )
          return serving
            .out()
            .split('\n')
            .some(
              line =>
                line.startsWith('{"kind":"startup-result"') && line.includes('"accepting":true'),
            )
        }, `${profile} to accept`)
        await during()
        serving.child.stdin?.end()
        expect(await serving.ended, `${profile}: ${serving.err().slice(-2000)}`).toBe(0)
      }

      let session = ''
      const say = async (words: string, runs: number, replies: readonly string[]) => {
        expect((await omne(['send-input', '--session', session, '--text', words])).status).toBe(0)
        let history = ''
        await until(
          async () => {
            history = await completedRuns(session)
            return runsEnded(history) === runs
          },
          `run ${String(runs)} to end`,
        )
        for (const reply of replies) expect(history).toContain(reply)
      }

      await under('single', async () => {
        const credential = `pw-${randomBytes(8).toString('hex')}`
        for (const step of ['register', 'login'])
          expect((await omne([step, '--login-identifier', 'lab'], credential)).status).toBe(0)
        const created = await omne(['create-session', '--definition', 'coding'])
        session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
        expect(session, created.stdout + created.stderr).not.toBe('')
        await say(FIRST, 1, ['答第一句。'])
      })
      await under('daemon', () => say(SECOND, 2, ['答第一句。', '答第二句。']))
      await under('single', () => say(THIRD, 3, ['答第一句。', '答第二句。', '答第三句。']))
      await under('daemon', async () => {
        const history = await completedRuns(session)
        expect(runsEnded(history)).toBe(3)
        for (const reply of ['答第一句。', '答第二句。', '答第三句。'])
          expect(history).toContain(reply)
      })
    },
  )
})
