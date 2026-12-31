// @module-tag slow
// One conversation from the first card to its last word, on the release tree: the person lets it have a book, says something more, and the work does not end while anything they said has no outcome.
import { expect, it } from 'vitest'
import { hasBlock, saidIn } from '../../support/reminder-blocks.ts'
import { historyOf, onReleaseTree, toolResults } from '../../support/release-tree.ts'
import { endedRuns, sendInput } from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import {
  agentThat,
  ASKED_FIRST,
  FAST,
  letsItOpen,
  looks,
  meets,
  NOTED,
  OPENS,
  records,
} from './journey.ts'

const ALSO = '顺便把版本号升到 1.2'

it(
  'a person opens the book by its card, each ask is gone through before the work ends, and a word said later needs an outcome of its own',
  { timeout: 300_000 },
  async () => {
    const { requests, script } = agentThat([
      [OPENS],
      [],
      [looks('call-look')],
      [meets('call-met', ['R1', 'R2'], 'call-look')],
      [],
      [],
      [records('call-word', { words: 'new', asks: [{ says: '版本号是 1.2' }] })],
      [looks('call-look-again')],
      [meets('call-version', ['R3'], 'call-look-again')],
      [],
    ])
    const options = {
      script,
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    } as const
    await onReleaseTree(options, async tree => {
      const session = await tree.startSession('把首页弄快，改动写进 CHANGELOG', 'general-purpose')
      await letsItOpen(tree, session)
      const first = await endedRuns(tree, session, 1)

      expect(hasBlock(requests[0], 'long-run.asked')).toBe(false)
      expect(toolResults(first).join('\n')).toContain('handoffs are no longer limited')
      expect(saidIn(requests[1], 'long-run.asked')['asks']).toEqual([`R1 ${FAST}`, `R2 ${NOTED}`])
      const sentBack = reminders(first).filter(text => text.includes(ASKED_FIRST))
      expect(sentBack).toHaveLength(1)
      expect(sentBack[0]).toContain(`R1 ${FAST}`)
      expect(requests).toHaveLength(5)

      await sendInput(tree, session, ALSO)
      const second = await endedRuns(tree, session, 2)
      expect(saidIn(requests[5], 'long-run.open')['words']).toEqual([`W2 ${ALSO}`])
      const asked = reminders(second).filter(text => text.includes(ASKED_FIRST))
      expect(asked).toHaveLength(2)
      expect(asked[1]).toContain(`W2 ${ALSO}`)
      expect(requests).toHaveLength(10)
      expect(toolResults(await historyOf(tree, session)).at(-1)).toContain('Nothing is open.')
    })
  },
)
