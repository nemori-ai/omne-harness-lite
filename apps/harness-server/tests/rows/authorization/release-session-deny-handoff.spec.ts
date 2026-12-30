// @module-tag slow
// A prohibition for the session belongs to the conversation: the session it goes on in after a handoff keeps it.
import { expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { onReleaseTree, toolResults } from '../../support/release-tree.ts'
import {
  count,
  options,
  PADDING,
  reply,
  settled,
  toldBy,
} from '../session-provider/changeover-support.ts'
import { answerCard, endedRuns, pendingCard, sendInput } from './release-flow-support.ts'

const RUN = 'PERSON-WORDS run it'
const FILL = 'PERSON-WORDS keep reading'
const REFUSED = 'a prohibition does not allow it'

function agentScript(): GatewayScript {
  let steps = 0
  return ({ asked }) => {
    const said = asked.last?.from === 'person' ? asked.last.text : ''
    const id = `step_${String((steps += 1))}`
    if (said.includes(RUN))
      return reply(asked, 'I run it.', {
        id,
        tool: 'Shell',
        command: 'execute',
        intent: 'test call',
        params: { script: 'echo it-ran' },
      })
    const lineage = toldBy(asked, 'session.lineage') as { this_session?: number } | undefined
    const isFilling = asked.transcript.lastIndexOf(FILL) > asked.transcript.lastIndexOf(RUN)
    if (!isFilling || (lineage?.this_session ?? 1) > 1) return reply(asked, 'Done.')
    return reply(asked, `STEP ${id}: ${PADDING}`, {
      id,
      tool: 'Ask',
      command: 'unknown',
      params: {},
    })
  }
}

it(
  'what was prohibited for the session stays so in the session the work is handed to, and is asked again once a person takes it back',
  { timeout: 480_000 },
  async () => {
    const asked = options(agentScript())
    await onReleaseTree(
      {
        ...asked,
        permission: 'auto_permission',
        extraHistoryKinds: [
          ...asked.extraHistoryKinds,
          'message.compaction',
          'session.permission-assigned',
        ],
        rowConfig: {
          'context-compaction': {
            handoff: { distortionThreshold: 0.05, steps: 1 },
            tuning: { statementsKept: 2 },
          },
        },
      },
      async tree => {
        const session = await tree.startSession(RUN)
        await answerCard(
          tree,
          await pendingCard(tree, session, 'the first run'),
          ['--option', 'deny-session'],
          'reply-first',
        )
        await endedRuns(tree, session, 1)
        await sendInput(tree, session, FILL)
        const filled = await settled(tree, session, 2)
        expect(count(filled, 'session.handed-off')).toBeGreaterThan(0)

        await sendInput(tree, session, `${RUN} again`)
        const third = toolResults(await settled(tree, session, 3)).join('\n')
        expect(third).toContain(REFUSED)
        expect(third).not.toContain('it-ran')
        expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])

        const denied = async () => {
          const told = await tree.cli(['list-session-denials', '--session', session])
          expect(told.status, told.stderr).toBe(0)
          return JSON.stringify(told)
        }
        expect(await denied()).toContain('Shell：执行')
        const gate = ['--capability', 'tool.Shell', '--gate', 'tool.run']
        const lifted = await tree.cli(['lift-session-denial', '--session', session, ...gate])
        expect(lifted.status, lifted.stderr).toBe(0)
        expect(await denied()).not.toContain('Shell：执行')
        await sendInput(tree, session, `${RUN} once more`)
        await pendingCard(tree, session, 'the run after it was taken back')
      },
    )
  },
)
