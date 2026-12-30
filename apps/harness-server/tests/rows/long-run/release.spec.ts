// @module-tag slow
// One conversation from the first card to its last word, on the release tree: the person lets it have a book, says something more, and the work does not end while anything they said has no outcome.
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { hasBlock, saidIn } from '../../support/reminder-blocks.ts'
import {
  historyOf,
  onReleaseTree,
  toolCallsByRequest,
  toolResults,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  sendInput,
} from '../authorization/release-flow-support.ts'
import { reminders } from '../goal/journey.ts'
import { ASKED_FIRST, FAST, meets, NOTED, OPENS, records } from './journey.ts'

const ALSO = '顺便把版本号升到 1.2'

it(
  'a person opens the book by its card, each ask is gone through before the work ends, and a word said later needs an outcome of its own',
  { timeout: 300_000 },
  async () => {
    const requests: Asked[] = []
    const script: readonly (readonly ScriptedToolCall[])[] = [
      [OPENS],
      [],
      [meets('call-met', ['R1', 'R2'])],
      [],
      [],
      [records('call-word', { words: 'new', asks: [{ says: '版本号是 1.2' }] })],
      [meets('call-version', ['R3'])],
      [],
    ]
    const options = {
      script: toolCallsByRequest(asked => {
        requests.push(asked)
        return script[requests.length - 1] ?? []
      }),
      permission: 'bypass-permissions',
      extraHistoryKinds: ['message.system_reminder'],
    } as const
    await onReleaseTree(options, async tree => {
      const session = await tree.startSession('把首页弄快，改动写进 CHANGELOG', 'general-purpose')
      const card = await pendingCard(tree, session, 'the book')
      await answerCard(tree, card, ['--option', 'allow-once'], 'reply-open')
      const first = await endedRuns(tree, session, 1)

      expect(hasBlock(requests[0], 'long-run.asked')).toBe(false)
      expect(toolResults(first).join('\n')).toContain('handoffs are no longer limited')
      expect(saidIn(requests[1], 'long-run.asked')['asks']).toEqual([`R1 ${FAST}`, `R2 ${NOTED}`])
      const sentBack = reminders(first).filter(text => text.includes(ASKED_FIRST))
      expect(sentBack).toHaveLength(1)
      expect(sentBack[0]).toContain(`R1 ${FAST}`)
      expect(requests).toHaveLength(4)

      await sendInput(tree, session, ALSO)
      const second = await endedRuns(tree, session, 2)
      expect(saidIn(requests[4], 'long-run.open')['words']).toEqual([`W1 ${ALSO}`])
      expect(reminders(second).filter(text => text.includes(ASKED_FIRST))).toHaveLength(2)
      expect(reminders(second).at(-1)).toContain(`W1 ${ALSO}`)
      expect(requests).toHaveLength(8)
      expect(toolResults(await historyOf(tree, session)).at(-1)).toContain('Nothing is open.')
    })
  },
)
