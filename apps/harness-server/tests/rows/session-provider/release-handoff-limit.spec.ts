// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import {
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

const LIMIT = 5
/** What the sixth session writes of its own before the agent is done: enough to compact it in place more than once. */
const GOES_ON = 12
const LIMIT_REACHED = 'session.handoff-limit-reached'

function agentScript() {
  const all: Asked[] = []
  const last: Asked[] = []
  const script: GatewayScript = ({ asked }) => {
    all.push(asked)
    if (all.length > 200) throw new Error('the long conversation did not come to its limit')
    const at = (toldBy(asked, 'session.lineage') as { this_session?: number })?.this_session ?? 1
    if (at > LIMIT) last.push(asked)
    if (last.length > GOES_ON) return reply(asked, 'Done.')
    const step = { id: `step_${String(all.length)}`, tool: 'Ask', command: 'unknown', params: {} }
    return reply(asked, `STEP ${String(all.length)}: ${PADDING}`, step)
  }
  return { all, last, script }
}

it(
  'a work thread hands off five times, then the sixth session compacts in place, tells the person once and finishes the work (C1, C2, C8)',
  { timeout: 480_000 },
  async () => {
    const { all, last, script } = agentScript()
    const asked = options(script)
    await onReleaseTree(
      {
        ...asked,
        extraHistoryKinds: [...asked.extraHistoryKinds, 'message.compaction'],
        rowConfig: {
          'context-compaction': { handoff: { distortionThreshold: 0.05, steps: 1 } },
        },
      },
      async tree => {
        const session = await tree.startSession(FIRST)
        const entries = await settled(tree, session, LIMIT + 1)
        expect(outcomesOf(entries)).toEqual([
          ...Array.from({ length: LIMIT }, () => 'handed-off'),
          'completed',
        ])
        expect(count(entries, 'session.opened')).toBe(LIMIT)
        const from = entries.findLastIndex(({ kind }) => kind === 'session.opened')
        const own = entries.slice(from).map(({ kind }) => kind)
        expect(own.filter(kind => kind === 'message.compaction').length).toBeGreaterThan(1)
        // One word for the person, right after the first compaction in place; the model hears nothing of it.
        expect(own.indexOf(LIMIT_REACHED)).toBeGreaterThan(own.indexOf('message.compaction'))
        expect(own.indexOf(LIMIT_REACHED)).toBeLessThan(own.lastIndexOf('message.compaction'))
        const told = entries.filter(({ kind }) => kind === LIMIT_REACHED)
        expect(told.map(({ payload }) => payload)).toMatchObject([{ handoffs: LIMIT }])
        expect(all.some(each => each.mentions('limit-reached'))).toBe(false)
        expect(last[0]?.mentions(BATON)).toBe(true)
        expect(toldBy(last.at(-1), 'session.lineage')).toMatchObject({
          this_session: LIMIT + 1,
          handoffs_so_far: LIMIT,
          handoff_limit: LIMIT,
        })
      },
    )
  },
)
