// @module-tag slow
import { randomBytes } from 'node:crypto'
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import {
  distributionPath,
  freePort,
  killTree,
  releaseAskingNobody,
  runOmne,
  serverBin,
} from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const distDir = dirname(serverBin)
const labBin = join(distDir, 'lab', 'bin.js')
const root = realpathSync(mkdtempSync(join('/tmp', 'lab-from-single-')))
prepareKeychain(root)
const started: ChildProcess[] = []
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
})

const FIRST = '第一句 from-single'
const SECOND = '第二句 under-daemon'
const SCRIPT = {
  steps: [
    { when: { has: [SECOND] }, say: '答第二句。' },
    { when: { has: [FIRST], lacks: [SECOND] }, say: '答第一句。' },
  ],
}

async function until(holds: () => boolean | Promise<boolean>, what: string, ms = 90_000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    if (await holds()) return
    await new Promise(done => setTimeout(done, 200))
  }
  throw new Error(`timed out waiting for ${what}`)
}

const runsEnded = (history: string): number =>
  (history.match(/run\.terminal: .* ended: completed/gu) ?? []).length

/** Spawns the built server in one process (the exact state layout a single build wrote), stops on stdin close. */
function spawnSingleLayout(env: NodeJS.ProcessEnv, scriptPath: string, port: number) {
  const runner = join(root, 'single-layout-runner.mjs')
  const url = (rel: string) => pathToFileURL(join(distDir, rel)).href
  writeFileSync(
    runner,
    `import { readFileSync } from 'node:fs'
import { startModelGateway } from ${JSON.stringify(url('lab/model-gateway/gateway.js'))}
import { answeredBy, parseModelScript, providerUrlOf, withModelRoute } from ${JSON.stringify(url('lab/model-gateway/script.js'))}
import { localServeInputs } from ${JSON.stringify(url('local/serve-local.js'))}
import { runServe } from ${JSON.stringify(url('run.js'))}
const bundled = JSON.parse(readFileSync(${JSON.stringify(distributionPath)}, 'utf8'))
const parsedScript = parseModelScript(readFileSync(${JSON.stringify(scriptPath)}, 'utf8'))
const gateway = await startModelGateway(
  async req => answeredBy(parsedScript, req).answer,
  req => providerUrlOf(parsedScript, req),
)
gateway.trustInProcess()
const local = localServeInputs({
  platform: process.platform,
  env: process.env,
  home: process.env.HOME,
  needOperator: true,
  needStateRoot: true,
  distribution: bundled,
  shutdownDeadlineMs: 10_000,
})
if (local.kind !== 'ready' || !local.operator || !local.stateRoot) {
  process.stderr.write(JSON.stringify(local) + String.fromCharCode(10))
  process.exit(2)
}
const operator = withModelRoute(local.operator, gateway.url)
const stop = new AbortController()
process.stdin.resume()
process.stdin.once('end', () => stop.abort())
process.stdin.once('close', () => stop.abort())
const res = await runServe({
  distribution: bundled,
  operator,
  stateRoot: local.stateRoot,
  port: ${String(port)},
  readinessTimeoutMs: 30_000,
  shutdownDeadlineMs: 10_000,
  drainDeadlineMs: 10_000,
  rootDisposalDeadlineMs: 10_000,
  dependencyDeadlineMs: 30_000,
  publisherKeys: [],
  instance: 'lab',
  stop: stop.signal,
  write: rec => process.stdout.write(JSON.stringify(rec) + String.fromCharCode(10)),
  stderr: line => process.stderr.write(line + String.fromCharCode(10)),
})
await gateway.close()
process.exit(res.exitCode)
`,
  )
  const child = spawn(process.execPath, [runner], {
    cwd: root,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  started.push(child)
  let out = ''
  let err = ''
  child.stdout.setEncoding('utf8').on('data', (c: string) => (out += c))
  child.stderr.setEncoding('utf8').on('data', (c: string) => (err += c))
  let gone: number | null | undefined
  const ended = new Promise<number | null>(r =>
    child.on('close', code => {
      gone = code
      r(code)
    }),
  )
  return { child, ended, out: () => out, err: () => err, gone: () => gone }
}

describe('a state directory left by a single-process build goes on under the one assembly (HS-67)', () => {
  it(
    'starts on a state directory populated by one process and continues the session under the daemon',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const home = join(root, 'home')
      const workspace = join(root, 'workspace')
      mkdirSync(workspace, { recursive: true })
      const script = join(root, 'script.json')
      writeFileSync(script, JSON.stringify(SCRIPT))
      const env: NodeJS.ProcessEnv = {
        PATH: process.env['PATH'] ?? '',
        HOME: root,
        USERPROFILE: root,
        OMNE_SERVER_HOME: home,
        NO_COLOR: '1',
      }
      const port = await freePort()
      const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
      const setup = spawn(
        process.execPath,
        [labBin, 'setup', '--port', String(port), '--workspace', workspace],
        { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] },
      )
      setup.stdin.end(`${key}\n`)
      expect(await new Promise<number | null>(r => setup.on('close', r))).toBe(0)

      const omne = (args: readonly string[], credential?: string) =>
        runOmne({
          args,
          home: join(root, 'omne'),
          server: `http://127.0.0.1:${String(port)}`,
          cwd: root,
          ...(credential === undefined ? {} : { credential }),
        })

      // Step 1: populate the state directory via one built process (exact layout a single build left).
      const single = spawnSingleLayout(env, script, port)
      let session = ''
      try {
        await until(() => {
          if (single.gone() !== undefined)
            throw new Error(`single exited ${String(single.gone())}: ${single.err().slice(-1000)}`)
          return single
            .out()
            .split('\n')
            .some(l => l.startsWith('{"kind":"startup-result"') && l.includes('"accepting":true'))
        }, 'single-layout process to accept')
        const credential = `pw-${randomBytes(8).toString('hex')}`
        for (const step of ['register', 'login'])
          expect((await omne([step, '--login-identifier', 'lab'], credential)).status).toBe(0)
        const created = await omne(['create-session', '--definition', 'coding'])
        session = (created.result?.['body'] as { session?: string } | undefined)?.session ?? ''
        expect(session, created.stdout + created.stderr).not.toBe('')
        expect((await omne(['send-input', '--session', session, '--text', FIRST])).status).toBe(0)
        await until(
          async () => runsEnded((await omne(['read-history', '--session', session])).stdout) === 1,
          'first run under single-process layout',
        )
      } finally {
        single.child.stdin.end()
        expect(await single.ended, single.err().slice(-1000)).toBe(0)
      }

      // Step 2: start the release daemon on the exact same state directory and continue the session. This one starts
      // new sessions in another mode, as an upgrade may: the old session goes on, in the mode it was created in.
      const bundled = releaseAskingNobody() as object
      const distribution = join(root, 'daemon.distribution.json')
      writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 2 }))
      const child = spawn(
        process.execPath,
        [
          labBin,
          'serve',
          '--distribution',
          distribution,
          '--stop-on-stdin-close',
          '--model-script',
          script,
        ],
        { cwd: root, env, stdio: ['pipe', 'pipe', 'pipe'] },
      )
      started.push(child)
      let out = ''
      let err = ''
      child.stdout.setEncoding('utf8').on('data', (c: string) => (out += c))
      child.stderr.setEncoding('utf8').on('data', (c: string) => (err += c))
      let gone: number | null | undefined
      const ended = new Promise<number | null>(r =>
        child.on('close', code => {
          gone = code
          r(code)
        }),
      )
      await until(() => {
        if (gone !== undefined)
          throw new Error(`daemon exited ${String(gone)}: ${err.slice(-1000)}`)
        return out
          .split('\n')
          .some(l => l.startsWith('{"kind":"startup-result"') && l.includes('"accepting":true'))
      }, 'the release daemon to accept on the single state directory')
      expect((await omne(['send-input', '--session', session, '--text', SECOND])).status).toBe(0)
      let history = ''
      await until(async () => {
        history = (await omne(['read-history', '--session', session])).stdout
        return runsEnded(history) === 2
      }, 'second run under the release daemon')
      expect(history).toContain('答第一句。')
      expect(history).toContain('答第二句。')
      const mode = await omne(['read-permission-mode', '--session', session])
      expect(mode.result?.['body']).toMatchObject({ mode: 'auto_permission' })
      child.stdin.end()
      expect(await ended, err.slice(-2000)).toBe(0)
    },
  )
})
