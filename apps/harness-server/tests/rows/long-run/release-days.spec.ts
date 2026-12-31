// @module-tag slow
// The work outlives its sessions: past the limit of handoffs, through compactions, and with the tool not touched since, it still does not end with an ask open.
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { onReleaseTree, type ScriptedToolCall } from '../../support/release-tree.ts'
import {
  count,
  FIRST,
  options,
  outcomesOf,
  PADDING,
  reply,
  settled,
  toldBy,
} from '../session-provider/changeover-support.ts'
import { reminders } from '../goal/journey.ts'
import { ASKED_FIRST, FAST, letsItOpen, looks, meets, NOTED, OPENS } from './journey.ts'

const LIMIT = 1
const SESSIONS = LIMIT + 2

const saying = (asked: Asked, call: ScriptedToolCall | undefined) =>
  call === undefined
    ? reply(asked, 'Done.')
    : reply(asked, 'On it.', { id: call.id, tool: call.tool, ...JSON.parse(call.arguments) })

function agentScript() {
  const all: Asked[] = []
  const last: Asked[] = []
  const wrapUp = [undefined, looks('call-look'), meets('call-met', ['R1', 'R2'], 'call-look')]
  const script: GatewayScript = ({ asked }) => {
    all.push(asked)
    if (all.length > 200) throw new Error('the long conversation did not hand off')
    if (all.length === 1) return saying(asked, OPENS)
    const which = (toldBy(asked, 'session.lineage') as { this_session?: number })?.this_session ?? 1
    if (which >= SESSIONS) {
      last.push(asked)
      return saying(asked, wrapUp[last.length - 1])
    }
    const step = { id: `step_${String(all.length)}`, tool: 'Ask', command: 'unknown', params: {} }
    return reply(asked, `STEP ${String(all.length)}: ${PADDING}`, step)
  }
  return { last, script }
}

it(
  'once the book is open the work hands off past the limit, each session is told all that is asked, and stopping is asked about',
  { timeout: 240_000 },
  async () => {
    const { last, script } = agentScript()
    const asked = options(script)
    await onReleaseTree(
      {
        ...asked,
        rowConfig: {
          'context-compaction': {
            handoff: { distortionThreshold: 0.05, steps: 1 },
            tuning: { statementsKept: 2 },
          },
          'session-handoffs': { limit: LIMIT },
        },
      },
      async tree => {
        const session = await tree.startSession(FIRST, 'general-purpose')
        await letsItOpen(tree, session)
        const entries = await settled(tree, session, SESSIONS)
        expect(outcomesOf(entries)).toEqual(['handed-off', 'handed-off', 'completed'])
        expect(count(entries, 'session.opened')).toBe(LIMIT + 1)
        expect(toldBy(last[0], 'session.lineage')).toMatchObject({ handoff_limit: 'none' })
        expect(toldBy(last[0], 'long-run.asked')).toMatchObject({
          asks: [`R1 ${FAST}`, `R2 ${NOTED}`],
        })
        const sentBack = reminders(entries).filter(text => text.includes(ASKED_FIRST))
        expect(sentBack).toHaveLength(1)
        expect(last).toHaveLength(4)
      },
    )
  },
)
