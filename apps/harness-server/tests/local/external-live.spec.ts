// @module-tag slow
// The local journey of an operator who adds a plugin's trusted part to a server that is already running.
import { randomBytes } from 'node:crypto'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { freePort, serverBin } from '../r9/support.ts'
import { externalRowDirectory } from '../support/external-row.ts'
import { until } from '../support/listening.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const memberDir = new URL('../..', import.meta.url).pathname
const bundled = JSON.parse(
  readFileSync(join(memberDir, 'config', 'serve.distribution.json'), 'utf8'),
) as Record<string, unknown>
const root = realpathSync(mkdtempSync(join('/tmp', 'external-live-')))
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

/** A row whose plugin writes the pid of the process that mounted it, once per mount. */
function markingRow(id: string, marks: string, requires: Record<string, string> = {}): string {
  return externalRowDirectory(root, {
    'row.mjs': `import { appendFileSync } from 'node:fs'
export function row() {
  return {
    declaration: { row: ${JSON.stringify(id)}, provides: [], requires: ${JSON.stringify(requires)} },
    plugin: {
      name: ${JSON.stringify(id)},
      inject: ${JSON.stringify(Object.keys(requires))},
      apply() { appendFileSync(${JSON.stringify(marks)}, process.pid + '\\n') },
    },
  }
}
`,
  })
}

const settingsRows = () =>
  (
    JSON.parse(readFileSync(join(home, 'config', 'server.json'), 'utf8')) as {
      externalRows?: { id: string }[]
    }
  ).externalRows?.map(row => row.id) ?? []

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

const marked = (marks: string): string[] =>
  existsSync(marks) ? readFileSync(marks, 'utf8').split('\n').filter(Boolean) : []

describe('an external row added while the server runs', () => {
  it('mounts in the running worker, stays across a worker restart and in the settings, and goes away on removal; a refused one changes nothing', async () => {
    const port = await freePort()
    const key = ['sk', 'or', 'v1', 'ext', randomBytes(10).toString('hex')].join('-')
    const setup = await run(['setup', '--port', String(port)], `${key}\n`)
    expect(setup.code, setup.stderr).toBe(0)

    const offline = join(root, 'offline.marks')
    const early = markingRow('early-row', offline)
    const before = await run(['external', 'add', 'early-row', early])
    expect(before.code, before.stderr).toBe(0)
    expect(lines(before.stdout).at(-1)).toMatchObject({
      kind: 'settings',
      externalRows: ['early-row'],
    })

    const distribution = join(root, 'serve.json')
    writeFileSync(distribution, JSON.stringify({ ...bundled, workers: 1 }))
    const daemon = spawn(process.execPath, [serverBin, 'serve', '--distribution', distribution], {
      cwd: root,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    daemon.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk))
    daemon.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk))
    const closed = new Promise<number | null>(resolve => daemon.on('close', resolve))
    try {
      await until(
        () => lines(stdout).some(r => r['kind'] === 'startup-result' && r['profile'] === 'daemon'),
        'the daemon to start',
        120_000,
      )
      expect(marked(offline)).toHaveLength(1)

      const marks = join(root, 'live.marks')
      const added = await run(['external', 'add', 'live-row', markingRow('live-row', marks)])
      expect(added.code, added.stderr + stderr).toBe(0)
      expect(lines(added.stdout).at(-1)).toMatchObject({
        kind: 'result',
        outcome: 'added',
        id: 'live-row',
      })
      expect(marked(marks)).toEqual([String(workerOf(daemon.pid))])
      expect(settingsRows()).toEqual(['early-row', 'live-row'])

      const refused = await run([
        'external',
        'add',
        'needy-row',
        markingRow('needy-row', join(root, 'needy.marks'), { noSuchPort: 'noSuchPort/1' }),
      ])
      expect(refused.code).toBe(3)
      expect(lines(refused.stdout).at(-1)).toMatchObject({ kind: 'result', outcome: 'refused' })
      expect(settingsRows()).toEqual(['early-row', 'live-row'])
      expect(existsSync(join(root, 'needy.marks'))).toBe(false)

      const first = workerOf(daemon.pid)
      process.kill(first, 'SIGKILL')
      await until(() => marked(marks).length === 2, 'the new worker to mount the row', 120_000)
      const second = workerOf(daemon.pid)
      expect(second).not.toBe(first)
      expect(marked(marks)).toEqual([String(first), String(second)])
      expect(marked(offline)).toHaveLength(2)

      const removed = await run(['external', 'remove', 'live-row'])
      expect(removed.code, removed.stderr).toBe(0)
      expect(lines(removed.stdout).at(-1)).toMatchObject({
        kind: 'result',
        outcome: 'removed',
        id: 'live-row',
      })
      expect(settingsRows()).toEqual(['early-row'])
      const listed = await run(['external', 'list'])
      expect(lines(listed.stdout).map(row => row['id'])).toEqual(['early-row'])
    } finally {
      daemon.kill('SIGTERM')
      await closed
    }
  }, 300_000)
})
