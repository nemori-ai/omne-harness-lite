// @module-tag slow
// What only the person can let happen waits on a card behind the work: the work goes on and ends, and the answer counts whenever it comes, once.
import { expect, it } from 'vitest'
import { onReleaseTreeRuns, toolResults, type ReleaseTree } from '../../support/release-tree.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import {
  agentThat,
  ASKED_FIRST,
  letsItOpen,
  looks,
  meets,
  OPENS,
  records,
  shows,
} from './journey.ts'

const LET = 'R2: the person let it be so.'

it.each([
  ['in the same process', false],
  ['after the server was started again', true],
])(
  'a drop is asked about on a card while the rest goes on, and the answer reaches the agent %s',
  { timeout: 360_000 },
  async (_when, isLater) => {
    const { requests, script } = agentThat([
      [OPENS],
      [records('call-drop', { words: [], drops: ['R2'] })],
      [looks('call-look')],
      [meets('call-met', ['R1'], 'call-look')],
      [],
      [shows('call-show')],
      [],
    ])
    let session = ''
    async function asked(tree: ReleaseTree) {
      session = await tree.startSession('把首页弄快', 'general-purpose')
      await letsItOpen(tree, session)
      const entries = await endedRuns(tree, session, 1)
      expect(reminders(entries).join('\n')).not.toContain(ASKED_FIRST)
      expect(toolResults(entries).join('\n')).toContain('with the person (R2)')
      expect(requests).toHaveLength(5)
    }
    async function answered(tree: ReleaseTree) {
      const card = await pendingCard(tree, session, 'the drop')
      await answerCard(tree, card, ['--option', 'let'], 'reply-drop')
      const entries = await endedRuns(tree, session, 2)
      expect(requests[5]?.transcript.split(LET)).toHaveLength(2)
      expect(toolResults(entries).at(-1)).toContain('Nothing is open.')
      expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
    }
    const options = {
      script,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    } as const
    await onReleaseTreeRuns(
      options,
      isLater
        ? [asked, answered]
        : [
            async tree => {
              await asked(tree)
              await answered(tree)
            },
          ],
    )
  },
)
