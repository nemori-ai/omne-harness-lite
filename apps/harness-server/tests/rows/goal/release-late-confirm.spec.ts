// @module-tag slow
// An agent whose list has no Goal proposes through Tools and ends its turn; the person confirms after that.
import { expect, it } from 'vitest'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
} from '../../support/release-tree.ts'
import { lastResult, toolsCall } from '../../support/tools-flow.ts'
import { answerCard } from '../authorization/release-flow-support.ts'
import { ASKED, count, DRAFT, proposed, reminders, WRITE } from './journey.ts'

const THROUGH = toolsCall('call-propose-through', 'execute', {
  name: 'Goal',
  command: 'propose',
  arguments: { body: DRAFT },
})

const agent = toolCallsByRequest(asked => {
  if (!asked.mentions(ASKED)) return []
  if (!asked.mentions(THROUGH.id)) return [THROUGH]
  const stands = asked.mentions('The person confirmed. The goal stands as revision 1.')
  return stands && !asked.mentions(WRITE.id) ? [WRITE] : []
})

it(
  'the goal a person confirms after the turn that proposed it ended wakes the session once: the agent reads that it stands and does the work',
  { timeout: 300_000 },
  async () => {
    const options = {
      script: answeringDecisions(agent, async () => ({ criterion: 'holds' }), []),
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    }
    await onReleaseTree(options, async tree => {
      const { session, card, agent: caller, goals } = await proposed(tree, 'coding')
      expect(await lastResult(tree, session, 2)).toContain('"state":"pending"')
      await answerCard(
        tree,
        card as never,
        ['--option', card.question.options[1]!.id],
        'reply-late',
      )
      const entries = await pollUntil(
        'the session to do the work of the goal on its own',
        () => historyOf(tree, session),
        found => count(found, 'run.terminal') === 3,
      )
      expect(count(entries, 'run.started')).toBe(3)
      const told = reminders(entries).filter(text => text.includes('The person confirmed.'))
      expect(told).toHaveLength(1)
      expect(told[0]).toContain('Goal propose')
      expect(await goals.read(caller, session)).toMatchObject({
        kind: 'done',
        value: { state: { status: 'settled', outcome: { kind: 'achieved' } } },
      })
    })
  },
)
