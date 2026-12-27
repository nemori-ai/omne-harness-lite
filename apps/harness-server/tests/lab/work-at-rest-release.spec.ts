// @module-tag slow
// A daemon with its one worker, as it is installed, and a session that has to rest first: a writer idles for half a minute.
// The worker opened that session once; only from then on a read of it at rest finds it held by nobody.
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { DRAFT } from '../rows/goal/journey.ts'
import { treeOf } from '../rows/media-intake/support.ts'
import {
  eventually,
  place,
  startLabDaemon,
  until,
  type LabDaemon,
} from '../support/lab-placement.ts'
import { sessionRef, tenantOf } from '../support/protocol-clients.ts'

const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADS = 90
const mark = (at: number): string => `PAD_${String(at).padStart(3, '0')}`
const pad = (at: number) => ({
  text: { seed: at, bytes: 40_000 },
  call: [{ id: mark(at), tool: 'Ask', arguments: { command: 'unknown-command', params: {} } }],
})
/** The agent fills its context until it hands the work on; from then on it only says it is done, which it never is. */
const SCRIPT = {
  usage: true,
  steps: [
    { when: { has: [BATON] }, say: '做完了。' },
    { when: { lacks: [mark(1)] }, ...pad(1) },
  ],
  follow: {
    prefix: 'PAD_',
    after: Object.fromEntries(
      Array.from({ length: PADS }, (_, at) => [mark(at + 1), pad(at + 2)] as const),
    ),
  },
  judgings: [{ when: {}, criterion: 'fails', exit: 0.01 }],
}
type Goal = Readonly<{ state: Readonly<{ status: string; rounds: number }> }>

let lab: LabDaemon
beforeAll(async () => {
  lab = await startLabDaemon({
    prefix: 'at-rest',
    script: SCRIPT,
    workers: 1,
    serveArgs: ['--compaction-trigger', '5'],
  })
}, 360_000)
afterAll(async () => {
  expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
}, 60_000)

it(
  'the work of a session that went on after a handoff is found while it rests: a person sends its paused goal on',
  { timeout: 480_000 },
  async () => {
    const world = await place(lab, 'together', 'rest')
    const { first: origin } = world
    const tenant = tenantOf(world.tenant)
    const { goal } = world.clients()
    const at = { tenant, session: sessionRef(origin) }
    const setting = () =>
      goal['write-goal']({
        ...at,
        operation: 'op-at-rest-1',
        proposal: { kind: 'set', draft: treeOf(DRAFT) },
        words: DRAFT.purpose,
      } as never)
    const set = await eventually(setting, answer => answer.outcome === 'succeeded', 30_000)
    expect(set).toMatchObject({ outcome: 'succeeded' })

    const times = async (kind: RegExp) =>
      (await world.omne(['read-history', '--session', origin])).stdout.match(kind)?.length ?? 0
    await until(
      async () => (await times(/session\.opened/gu)) > 0,
      'the session to hand its work on',
      240_000,
    )
    const goalSeen = async (): Promise<Goal | null> => {
      const read = await goal['read-goal'](at)
      return read.outcome === 'succeeded' ? (read.body.goal as Goal | null) : null
    }
    const paused = await eventually(goalSeen, seen => seen?.state.status === 'paused', 90_000)
    expect(paused?.state.status).toBe('paused')

    const holder = (of: string) => lab.holderOf(world.tenant, sessionDomainOf(world.tenant, of))

    const runs = () => times(/run\.started/gu)
    const before = await runs()
    await until(async () => (await holder(origin)) === undefined, 'the session to rest', 120_000)
    const resumed = await goal['command-goal']({
      tenant,
      session: sessionRef(origin),
      generation: 1,
      command: { kind: 'resume' },
    } as never)
    expect(resumed).toMatchObject({ outcome: 'succeeded' })
    expect(await eventually(runs, count => count > before, 60_000)).toBeGreaterThan(before)
  },
)
