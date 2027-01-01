// @module-tag slow
// A proposal waits on its card after its turn ended; meanwhile the person sets the next goal themselves.
import { expect, it } from 'vitest'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
} from '../../support/release-tree.ts'
import { toolsCall } from '../../support/tools-flow.ts'
import { ASKED, DRAFT, goalIn, proposed, reminders } from './journey.ts'

const THROUGH = toolsCall('call-propose-through', 'execute', {
  name: 'Goal',
  command: 'propose',
  arguments: { body: DRAFT },
})

const agent = toolCallsByRequest(asked =>
  asked.mentions(ASKED) && !asked.mentions(THROUGH.id) ? [THROUGH] : [],
)

it(
  'the card of a proposal closes once another goal stands, and the call that asked says it set nothing',
  { timeout: 300_000 },
  async () => {
    const options = {
      script: answeringDecisions(agent, async () => ({ criterion: 'holds' }), []),
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    }
    await onReleaseTree(options, async tree => {
      const { session } = await proposed(tree, 'coding', async made => {
        // The session had a goal: what is proposed next is made on its end.
        expect(await goalIn(tree, made).set('op-first')).toMatchObject({ outcome: 'succeeded' })
        expect(await goalIn(tree, made).cancel()).toMatchObject({ outcome: 'succeeded' })
      })
      const waiting = () => tree.cards({ sessionRef: session })
      expect(await waiting()).toHaveLength(1)
      // Until the call is handed over, its outcome is the result itself and no reminder follows.
      await pollUntil(
        'the call to be handed over',
        () => historyOf(tree, session),
        entries => toolResults(entries).join().includes('suspended'),
      )
      expect(await goalIn(tree, session).set('op-next')).toMatchObject({ outcome: 'succeeded' })
      await pollUntil('the outdated card to close', waiting, cards => cards.length === 0)
      const told = await pollUntil(
        'the session to read how the call ended',
        async () => reminders(await historyOf(tree, session)),
        texts => texts.some(text => text.includes('this call set nothing')),
      )
      expect(told.join()).not.toContain('The person confirmed.')
    })
  },
)
