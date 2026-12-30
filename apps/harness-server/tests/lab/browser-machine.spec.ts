import { execFileSync } from 'node:child_process'
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { serverRun } from '@omne-harness/browser-host-local'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { resolveLocations } from '../../src/local/locations.ts'
import { BROWSER_HOST, browsable, serveTestSite } from '../support/lab-browser.ts'
import { place, roundOf, startLabDaemon, until, type LabDaemon } from '../support/lab-placement.ts'
import { releaseDistribution } from '../support/release-tree.ts'

const OPEN = '打开测试站 trip'
const tripScript = (site: string) => ({
  steps: [
    {
      when: { has: [OPEN], lacks: ['call_trip_open'] },
      call: [
        {
          id: 'call_trip_open',
          tool: 'Browser',
          arguments: { command: 'open', params: { url: `${site}/form` } },
        },
      ],
    },
    { when: { has: [OPEN, 'call_trip_open'] }, say: '开过了。' },
  ],
})

const OPENED = /done Browser open tab=[0-9a-z]+[.][0-9]+[.][0-9]+/u
const REFUSED = 'the browser is not available on this machine now'
const TOUCHED = 'the seat was touched (window-shown)'

function linesOf(lab: LabDaemon, event: string): readonly Record<string, unknown>[] {
  return lab
    .out()
    .split('\n')
    .filter(line => line.includes(`"${event}"`))
    .flatMap(line => {
      try {
        return [JSON.parse(line) as Record<string, unknown>]
      } catch {
        return []
      }
    })
}

const touchedLogs = (lab: LabDaemon): number =>
  linesOf(lab, 'child-record').filter(line => {
    const record = line['record'] as { signal?: unknown; fields?: { text?: unknown } } | undefined
    return record?.signal === 'log' && String(record.fields?.text).includes(TOUCHED)
  }).length

const workerPid = (lab: LabDaemon, slot: number): number => {
  const children = linesOf(lab, 'startup-result')[0]?.['children']
  const child = (children as readonly { slot?: number; pid?: number }[] | undefined)?.find(
    each => each.slot === slot,
  )
  const pid = Number(child?.pid)
  if (!(pid > 0)) throw new Error(`no pid of worker ${String(slot)}`)
  return pid
}

/** The run a worker counts marks by: its front door, which started it, and when this machine booted. */
const runOf = (lab: LabDaemon) =>
  serverRun(
    process.platform,
    Number(
      execFileSync('ps', ['-o', 'ppid=', '-p', String(workerPid(lab, 1))], { encoding: 'utf8' }),
    ),
  )

/** The state directory of the host row, where the mark of a touched seat is kept. */
function hostFilesOf(lab: LabDaemon): string {
  const env = { OMNE_SERVER_HOME: dirname(lab.stateRoot) }
  const located = resolveLocations({ platform: process.platform, env, home: lab.root })
  if (located.kind !== 'located') throw new Error(located.message)
  return located.locations.hostFilesDir
}

function markTouched(lab: LabDaemon, run: string): void {
  const directory = hostFilesOf(lab)
  mkdirSync(directory, { recursive: true })
  const pending = join(directory, 'browser-seat.json.test')
  writeFileSync(
    pending,
    JSON.stringify({ run, which: 'window-shown', at: new Date().toISOString() }),
  )
  renameSync(pending, join(directory, 'browser-seat.json'))
}

/** The browser host processes this lab started, found by where their data lives. */
const hostsUnder = (root: string): number =>
  execFileSync('ps', ['-axo', 'command'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .filter(line => line.includes('--omne-host-data=') && line.includes(root)).length

describe('a touched seat stops the browsers of every worker of the machine, for the rest of the run', () => {
  let site: Awaited<ReturnType<typeof serveTestSite>> | undefined
  let lab: LabDaemon | undefined
  beforeEach(({ skip }) => skip(!browsable, 'the browser host is packaged on macOS only'))
  beforeAll(async () => {
    if (!browsable) return
    site = await serveTestSite()
    const { rows } = releaseDistribution({ permission: 'bypass-permissions' }) as { rows: unknown }
    lab = await startLabDaemon({
      prefix: 'lab-browser-machine',
      script: tripScript(site.origin),
      distribution: { rows },
      settings: { browserHost: BROWSER_HOST },
    })
  }, 240_000)
  afterAll(async () => {
    if (lab !== undefined) {
      const root = lab.root
      expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
      expect(hostsUnder(root)).toBe(0)
    }
    await site?.close()
  }, 60_000)

  it(
    'whichever worker holds the tenant, and on a worker that started after it',
    { tags: ['slow'], timeout: 400_000 },
    async () => {
      if (lab === undefined) throw new Error('the lab did not start')
      const daemon = lab
      markTouched(daemon, '1@1')
      const one = await place(daemon, 'together', 'trip-one')
      const two = await place(daemon, 'apart', 'trip-two')
      for (const world of [one, two])
        expect(await roundOf(world, world.first, OPEN)).toMatch(OPENED)
      expect(hostsUnder(daemon.root)).toBe(2)

      markTouched(daemon, await runOf(daemon))
      const touched = Date.now()
      await until(
        () => hostsUnder(daemon.root) === 0,
        'every browser of the machine to stop',
        10_000,
      )
      expect(Date.now() - touched).toBeLessThanOrEqual(2_000)
      await until(() => touchedLogs(daemon) === 2, 'both workers to say why', 10_000)
      for (const world of [one, two])
        expect(await roundOf(world, world.second, OPEN)).toContain(REFUSED)

      process.kill(workerPid(daemon, 1), 'SIGKILL')
      await until(
        () => linesOf(daemon, 'child-restarted').some(line => line['slot'] === 1),
        'worker 1 to start again',
      )
      const three = await place(daemon, 'together', 'trip-three')
      expect(await roundOf(three, three.first, OPEN)).toContain(REFUSED)
      expect(hostsUnder(daemon.root)).toBe(0)
    },
  )
})
