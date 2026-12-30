// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import {
  at,
  BATON,
  count,
  FIRST,
  options,
  outcomesOf,
  PADDING,
  reply,
  settled,
  toldBy,
} from './changeover-support.ts'

const GO_ON = 'PERSON-WORDS go on with it'
/** Not the number the release ships: a deployment sets its own. */
const LIMIT = 2
const UNLIMITED = { providerId: 'session', definitionId: 'handoffs', item: 'unlimited' }
const LIMIT_REACHED = 'session.handoff-limit-reached'

function agentScript() {
  const all: Asked[] = []
  const last: Asked[] = []
  const script: GatewayScript = ({ asked }) => {
    all.push(asked)
    if (all.length > 200) throw new Error('the long conversation did not come to its limit')
    const which = (toldBy(asked, 'session.lineage') as { this_session?: number })?.this_session ?? 1
    if (which > LIMIT) last.push(asked)
    if (which > LIMIT + 1) return reply(asked, 'Done.')
    const step = { id: `step_${String(all.length)}`, tool: 'Ask', command: 'unknown', params: {} }
    return reply(asked, `STEP ${String(all.length)}: ${PADDING}`, step)
  }
  return { all, last, script }
}

it(
  'a work thread hands off as often as the deployment says; the session after that tells the person, and ends in a failure that says so when it is full too; lifted, the work goes on where the person speaks again (C1, C2, C3, C5)',
  { timeout: 480_000 },
  async () => {
    const { all, last, script } = agentScript()
    const asked = options(script)
    await onReleaseTree(
      {
        ...asked,
        extraHistoryKinds: [...asked.extraHistoryKinds, 'message.compaction'],
        rowConfig: {
          'context-compaction': {
            handoff: { distortionThreshold: 0.05, steps: 1 },
            tuning: { statementsKept: 2 },
          },
          'session-handoffs': { limit: LIMIT },
        },
      },
      async tree => {
        const session = await tree.startSession(FIRST)
        const entries = await settled(tree, session, LIMIT + 1)
        expect(outcomesOf(entries)).toEqual([
          ...Array.from({ length: LIMIT }, () => 'handed-off'),
          'failed',
        ])
        expect(count(entries, 'session.opened')).toBe(LIMIT)
        const from = entries.findLastIndex(({ kind }) => kind === 'session.opened')
        const own = entries.slice(from).map(({ kind }) => kind)
        // It is compacted as every session before it was, and stops where they handed off.
        expect(own.filter(kind => kind === 'message.compaction')).toHaveLength(1)
        expect(own.indexOf(LIMIT_REACHED)).toBeGreaterThan(own.indexOf('message.compaction'))
        expect(own.indexOf(LIMIT_REACHED)).toBeLessThan(own.indexOf('run.terminal'))
        const told = entries.filter(({ kind }) => kind === LIMIT_REACHED)
        expect(told.map(({ payload }) => payload)).toMatchObject([{ handoffs: LIMIT }])
        expect(all.some(each => each.mentions('limit-reached'))).toBe(false)
        expect(last[0]?.mentions(BATON)).toBe(true)
        expect(toldBy(last.at(-1), 'session.lineage')).toMatchObject({
          this_session: LIMIT + 1,
          handoffs_so_far: LIMIT,
          handoff_limit: LIMIT,
        })
        const { session: client } = tree.clients
        const where = at(tree, session)
        const waiting = await client['read-waiting'](where)
        if (waiting.outcome !== 'succeeded' || waiting.body.waiting === null)
          throw new Error(JSON.stringify(waiting))
        expect(waiting.body.waiting.cause).toMatchObject({ kind: 'handoffs-spent' })

        // A person who asks for a compaction now hears that there is none, and why; the model does not.
        const compacting = { ...where, controlId: 'compact' }
        expect(await client['compact-session'](compacting)).toMatchObject({ outcome: 'succeeded' })
        const pressed = await settled(tree, session, LIMIT + 2)
        expect(outcomesOf(pressed).at(-1)).toBe('completed')
        expect(count(pressed, 'message.compaction')).toBe(count(entries, 'message.compaction'))
        const heard = pressed.filter(({ kind }) => kind === 'session.compaction-ended')
        // The first is the end of the Run that was full; the second is the answer to the person.
        expect(heard.map(({ payload }) => payload)).toMatchObject([
          { ended: { ending: 'handoffs-spent', calledFor: 'budget' } },
          { ended: { ending: 'handoffs-spent', calledFor: 'requested' } },
        ])

        // Words said while the limit stands end the same way at once: nothing is compacted for them.
        const spoken = await tree.cli(['send-input', '--session', session, '--text', GO_ON])
        expect(spoken.status, spoken.stderr).toBe(0)
        const again = await settled(tree, session, LIMIT + 3)
        expect(outcomesOf(again).at(-1)).toBe('failed')
        expect(count(again, 'message.compaction')).toBe(count(entries, 'message.compaction'))

        const value = { kind: 'set', value: { kind: 'boolean', value: true } } as const
        const lifting = { ...where, controlId: 'lift', setting: UNLIMITED, value }
        expect(await client['set-session-setting'](lifting)).toMatchObject({ outcome: 'succeeded' })
        const listed = await client['list-session-settings'](where)
        expect(listed.outcome === 'succeeded' && listed.body.settings).toMatchObject([
          {
            setting: UNLIMITED,
            own: value,
            effective: { value, source: 'session' },
            locked: false,
          },
        ])
        const sent = await tree.cli(['send-input', '--session', session, '--text', GO_ON])
        expect(sent.status, sent.stderr).toBe(0)
        const further = await settled(tree, session, LIMIT + 5)
        expect(outcomesOf(further).slice(-2)).toEqual(['handed-off', 'completed'])
        expect(count(further, 'session.opened')).toBe(LIMIT + 1)
        expect(count(further, LIMIT_REACHED)).toBe(1)
        expect(toldBy(last.at(-1), 'session.lineage')).toMatchObject({
          this_session: LIMIT + 2,
          handoff_limit: 'none',
        })
      },
    )
  },
)
