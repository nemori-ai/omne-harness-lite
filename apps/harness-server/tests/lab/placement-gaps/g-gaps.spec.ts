// @module-tag slow
import { sessionDomainOf } from '@omne-harness/sql-contract'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  place,
  roundOf,
  startLabDaemon,
  until,
  type LabDaemon,
} from '../../support/lab-placement.ts'
import { setSessionMode } from './a-support.ts'

const OPENING = 'g1-program-in-the-background'
const LAST_CALL = 'g1-last-call'
// Each wait is under the minute at which a call goes to the background by itself; together they outlast the
// idle time of the writer, after which a unit whose work ended is let go.
const PROGRAM = [
  'await Shell.execute({ script: "sleep 45" })',
  'await Shell.execute({ script: "sleep 45" })',
  `const said = await Shell.execute({ script: "echo ${LAST_CALL}" })`,
  'return said.stdout',
].join('\n')
const QUIET_MS = 75_000
const SCRIPT = {
  steps: [
    {
      when: { has: [OPENING], lacks: ['call_g1_code'] },
      call: [
        {
          id: 'call_g1_code',
          tool: 'Code',
          arguments: {
            command: 'execute',
            intent: 'wait, then call once more',
            code: PROGRAM,
            run_in_background: true,
          },
        },
      ],
    },
    { when: { has: [OPENING, 'call_g1_code'] }, say: 'g1-launched' },
  ],
}

const OUTCOME = /^#\d+ message\.system_reminder: This is background call /mu

/** The epochs the daemon routed the unit of a session with, in the order it wrote them. */
function routedEpochs(out: string, session: string): readonly number[] {
  const epochs: number[] = []
  for (const line of out.split('\n')) {
    if (!line.includes('"kind":"route"')) continue
    const record = JSON.parse(line) as { unit?: unknown; epoch?: unknown }
    if (typeof record.unit === 'string' && record.unit.endsWith(`/${session}`))
      epochs.push(Number(record.epoch))
  }
  return epochs
}

describe('group g placement gaps (work that outlives its Run)', () => {
  let lab: LabDaemon | undefined

  beforeAll(async () => {
    lab = await startLabDaemon({ prefix: 'lab-gaps-g', script: SCRIPT })
  }, 360_000)

  afterAll(async () => {
    if (lab !== undefined) expect(await lab.stop(), lab.err().slice(-2000)).toBe(0)
  }, 60_000)

  it(
    'the unit of a session stays held while a call of it runs in the background, long after its Run ended',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const world = await place(lab!, 'together', 'g1')
      const session = world.first
      await setSessionMode(world, session, 'bypass-permissions')
      const launched = await roundOf(world, session, OPENING)
      expect(launched).toContain('This call started in the background')
      // No request names the session in this time: one through the front would have its unit taken up again.
      await new Promise(done => setTimeout(done, QUIET_MS))
      expect(routedEpochs(world.lab.out(), session)).toEqual([1])
      expect(await world.lab.holderOf(world.tenant, sessionDomainOf(world.tenant, session))).toBe(
        'worker-1',
      )
      let history = ''
      await until(
        async () => {
          history = (await world.omne(['read-history', '--session', session])).stdout
          return OUTCOME.test(history)
        },
        'the outcome of the program',
        90_000,
      )
      const reminder = history.slice(history.search(OUTCOME))
      expect(reminder).toContain(LAST_CALL)
      expect(reminder).not.toContain('unavailable')
    },
  )
})
