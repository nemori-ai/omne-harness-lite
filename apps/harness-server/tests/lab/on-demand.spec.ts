// @module-tag slow
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { connectStorage, leaseKeyOf } from '@omne-harness/sqlite-provider'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { socketOf } from '../../src/daemon-supervision.ts'
import { runOmne, savedTenant, type CliRun } from '../r9/support.ts'
import { startLabDaemon, until, type LabDaemon } from '../support/lab-placement.ts'

const QUICK = '答一句 on-demand'
const HOLD = '等一会儿 on-demand'
// The held rounds go on when the test says so: how long the slots take to start is not measured by them.
const GO = join(realpathSync(mkdtempSync(join(tmpdir(), 'on-demand-go-'))), 'go')
const SCRIPT = {
  steps: [
    { when: { has: [QUICK], lacks: [HOLD] }, say: '答了。' },
    {
      when: { has: [HOLD], lacks: ['call_hold'] },
      call: [
        {
          id: 'call_hold',
          tool: 'Shell',
          arguments: {
            command: 'execute',
            intent: 'hold the run',
            params: { script: `while [ ! -f '${GO}' ]; do sleep 0.2; done` },
          },
        },
      ],
    },
    { when: { has: [HOLD, 'call_hold'] }, say: '好了。' },
  ],
}

type Line = Readonly<Record<string, unknown>>
const linesOf = (out: string, kind: string): Line[] =>
  out
    .split('\n')
    .filter(line => line.startsWith('{'))
    .map(line => JSON.parse(line) as Line)
    .filter(line => line['kind'] === kind)

const sessionOf = (created: CliRun): string => {
  const session = (created.result?.['body'] as { session?: string } | undefined)?.session
  if (typeof session !== 'string' || session === '')
    throw new Error(`no session created: ${created.stdout}${created.stderr}`)
  return session
}

const ENDED = /run\.terminal: .* ended: /gu

describe('the slots of a daemon, started as they are needed', () => {
  let lab: LabDaemon
  let omne: (args: readonly string[], origin?: string) => Promise<CliRun>
  let tenant: string
  beforeAll(async () => {
    lab = await startLabDaemon({ prefix: 'on-demand', script: SCRIPT, workers: 4 })
    const cli = join(lab.root, 'omne-on-demand')
    const credential = `pw-${randomBytes(8).toString('hex')}`
    omne = (args, origin = lab.origin) =>
      runOmne({ args, home: cli, server: origin, cwd: lab.root, credential })
    for (const step of ['register', 'login'])
      expect((await omne([step, '--login-identifier', 'on-demand'])).status).toBe(0)
    tenant = savedTenant(cli)
  }, 360_000)
  afterAll(async () => {
    expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  const ownerOf = async (session: string) => {
    const ledger = await connectStorage(socketOf(lab.stateRoot, { role: 'storage' }))
    try {
      const domain = sessionDomainOf(tenant, session)
      return await ledger.ownerOf(leaseKeyOf({ kind: 'tenant', tenant }, domain))
    } finally {
      ledger.close()
    }
  }
  const endedOf = (history: string): number => history.match(ENDED)?.length ?? 0
  const runningSlots = (): Set<unknown> => {
    const [started] = linesOf(lab.out(), 'startup-result')
    const children = (started?.['children'] ?? []) as readonly Line[]
    return new Set([
      ...children.filter(child => child['role'] === 'worker').map(child => child['slot']),
      ...linesOf(lab.out(), 'child-started').map(line => line['slot']),
    ])
  }
  const send = async (session: string, words: string) => {
    const before = endedOf((await omne(['read-history', '--session', session])).stdout)
    expect((await omne(['send-input', '--session', session, '--text', words])).status).toBe(0)
    return async () => {
      let history = ''
      await until(
        async () => {
          history = (await omne(['read-history', '--session', session])).stdout
          return endedOf(history) > before
        },
        `the run of ${session} to end`,
        180_000,
      )
      return history
    }
  }
  const roundOf = async (session: string, words: string) => (await send(session, words))()

  it(
    'starts the first slot only and says how many it may start and how many run',
    { tags: ['slow'], timeout: 60_000 },
    () => {
      const [started] = linesOf(lab.out(), 'startup-result')
      expect(started).toMatchObject({ workers: 4, running: 1 })
      expect(started?.['children']).toMatchObject([
        { role: 'storage' },
        { role: 'worker', slot: 1 },
      ])
    },
  )

  it(
    'lets a session go once its work ended and it was idle, and after a restart places eight of them by the load: at least four slots run',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const sessions: string[] = []
      for (let at = 0; at < 8; at += 1)
        sessions.push(sessionOf(await omne(['create-session', '--definition', 'coding'])))
      for (const session of sessions) expect(await roundOf(session, QUICK)).toContain('答了。')
      await until(
        async () => (await Promise.all(sessions.map(ownerOf))).every(owner => owner === null),
        'every session to be let go',
        180_000,
      )
      await lab.restart?.()
      const [restarted] = linesOf(lab.out(), 'startup-result')
      expect(restarted?.['running']).toBeLessThan(4)
      const sent = Promise.all(sessions.map(session => send(session, HOLD)))
      await until(() => runningSlots().size >= 4, 'four slots to run for the load', 120_000)
      const ends = await sent
      writeFileSync(GO, '')
      for (const history of await Promise.all(ends.map(end => end())))
        expect(history).toContain('好了。')
    },
  )

  it(
    'after a restart answers a session whose home is a slot that has not started again: the door starts it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      rmSync(GO, { force: true })
      const session = sessionOf(await omne(['create-session', '--definition', 'coding'], lab.at(3)))
      expect(
        (await omne(['send-input', '--session', session, '--text', HOLD], lab.at(3))).status,
      ).toBe(0)
      await until(async () => (await ownerOf(session))?.owner === 'worker-3', 'worker-3 to hold it')
      await lab.restart?.()
      expect(await ownerOf(session)).toMatchObject({ owner: 'worker-3' })
      expect((await omne(['read-history', '--session', session])).status).toBe(0)
      writeFileSync(GO, '')
      await roundOf(session, QUICK)
      expect(runningSlots()).toContain(3)
    },
  )

  it(
    'keeps at a restart the staging areas of the slots it may start and has not started, and clears those past its slots',
    { tags: ['slow'], timeout: 120_000 },
    async () => {
      const domain = join(lab.stateRoot, 'assets', 'on-demand-domain')
      for (const area of ['.staging-3', '.staging-5']) {
        mkdirSync(join(domain, area, 'op'), { recursive: true })
        writeFileSync(join(domain, area, 'op', 'left'), 'left\n')
      }
      await lab.restart?.()
      await until(() => !existsSync(join(domain, '.staging-5')), 'the area past the slots to go')
      expect(existsSync(join(domain, '.staging-3', 'op', 'left'))).toBe(true)
    },
  )
})
