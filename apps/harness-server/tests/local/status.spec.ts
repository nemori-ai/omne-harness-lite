// @module-tag slow
// The journey of an operator, or an agent, asking whether this machine's server is up, and why not.
import { randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { freePort, serverBin } from '../r9/support.ts'
import { externalRowDirectory, externalRowSource } from '../support/external-row.ts'
import { until } from '../support/listening.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const memberDir = new URL('../..', import.meta.url).pathname
const bundled = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
) as Record<string, unknown>
const root = realpathSync(mkdtempSync(join('/tmp', 'server-status-')))
prepareKeychain(root)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const home = join(root, 'omne')
const env: NodeJS.ProcessEnv = {
  PATH: process.env['PATH'] ?? '',
  HOME: root,
  OMNE_SERVER_HOME: home,
  NO_COLOR: '1',
}

function run(args: readonly string[], input = '') {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(resolve => {
    const child = spawn(process.execPath, [serverBin, ...args], { cwd: root, env })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    child.on('close', code => resolve({ code, stdout, stderr }))
    child.stdin.end(input)
  })
}

const lines = (text: string): Record<string, unknown>[] =>
  text
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Record<string, unknown>)

async function status(): Promise<{ code: number | null; said: Record<string, unknown> }> {
  const asked = await run(['status'])
  return { code: asked.code, said: lines(asked.stdout).at(-1) ?? {} }
}

const settingsFile = join(home, 'config', 'server.json')
const identity = JSON.parse(
  readFileSync(join(memberDir, 'dist', 'omne-identity.json'), 'utf8'),
) as {
  commit: string
}

const workerOf = (parent: number | undefined): number =>
  spawnSync('ps', ['-axo', 'pid=,ppid=,command='])
    .stdout.toString()
    .split('\n')
    .map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(
      found =>
        found !== null && Number(found[2]) === parent && / --role worker/.test(found[3] ?? ''),
    )
    .map(found => Number(found?.[1]))[0] ?? 0

describe('the status of this machine’s server', () => {
  it('says why a start was refused, what a serving process runs, and how the last one ended', async () => {
    const none = await status()
    expect(none.code).toBe(3)
    expect(none.said).toMatchObject({ serving: false, process: null, lastStart: null })

    const port = await freePort()
    const key = ['sk', 'or', 'v1', 'status', randomBytes(10).toString('hex')].join('-')
    const setup = await run(['setup', '--port', String(port)], `${key}\n`)
    expect(setup.code, setup.stderr).toBe(0)
    const distribution = join(root, 'serve.json')
    writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 1 }))

    // A key this build does not know: the start is refused once, with the reason kept.
    const good = readFileSync(settingsFile, 'utf8')
    writeFileSync(settingsFile, JSON.stringify({ ...JSON.parse(good), keyFromTheFuture: true }))
    const refused = await run(['serve', '--distribution', distribution])
    expect(refused.code).toBe(2)
    const afterRefusal = await status()
    expect(afterRefusal.code).toBe(3)
    expect(afterRefusal.said['lastStart']).toMatchObject({
      outcome: 'refused',
      exitCode: 2,
      commit: identity.commit,
    })
    expect(String((afterRefusal.said['lastStart'] as { detail?: string }).detail)).toContain(
      'keyFromTheFuture',
    )
    writeFileSync(settingsFile, good)

    const fine = externalRowDirectory(root, {
      'row.mjs': externalRowSource({ row: 'fine-row', requires: {} }),
    })
    const needy = externalRowDirectory(root, {
      'row.mjs': externalRowSource({ row: 'needy-row', requires: { noSuchPort: 'noSuchPort/1' } }),
    })
    expect((await run(['external', 'add', 'fine-row', fine])).code).toBe(0)
    expect((await run(['external', 'add', 'needy-row', needy])).code).toBe(0)

    const daemon = spawn(process.execPath, [serverBin, 'serve', '--distribution', distribution], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    daemon.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    daemon.stderr.setEncoding('utf8').on('data', () => undefined)
    const closed = new Promise<number | null>(resolve => daemon.on('close', resolve))
    try {
      await until(
        () => lines(stdout).some(r => r['kind'] === 'startup-result' && r['profile'] === 'daemon'),
        'the daemon to start',
        120_000,
      )
      const up = await status()
      expect(up.code).toBe(0)
      expect(up.said).toMatchObject({
        serving: true,
        process: {
          pid: daemon.pid,
          port,
          workers: [{ slot: 1, pid: workerOf(daemon.pid) }],
          external: [
            { id: 'fine-row', admission: 'admitted', state: 'active' },
            { id: 'needy-row', admission: 'refused', state: 'not-active' },
          ],
        },
        lastStart: {
          outcome: 'serving',
          pid: daemon.pid,
          port,
          distribution,
          commit: identity.commit,
        },
      })
    } finally {
      daemon.kill('SIGTERM')
      expect(await closed).toBe(0)
    }
    const down = await status()
    expect(down.code).toBe(3)
    expect(down.said).toMatchObject({
      serving: false,
      lastStart: { outcome: 'stopped', exitCode: 0, pid: daemon.pid },
    })
  }, 300_000)
})
