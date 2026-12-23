// @module-tag slow
import { expect, it } from 'vitest'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
} from '../support/release-tree.ts'

const ASKED = 'Look at the help many times. Never touch the release branch.'
const FOLDED = '[OMNE_WZ_SPINE_V3]'
const STEPS = 70
const CALLS_PER_STEP = 16

const reply = (delta: object, finish: string) => ({
  status: 200,
  contentType: 'text/event-stream',
  body: sse([
    { model: 'minimax/minimax-m4', choices: [{ delta }] },
    { choices: [{ delta: {}, finish_reason: finish }] },
  ]),
})
const helpCalls = (step: number) => ({
  tool_calls: Array.from({ length: CALLS_PER_STEP }, (_, index) => ({
    index,
    id: `call_${step}_${index}`,
    type: 'function',
    function: { name: 'Files', arguments: '{"command":"help","params":{"name":"read"}}' },
  })),
})

const kindsOf = (entries: readonly Entry[], kind: string) =>
  entries.filter(entry => entry.kind === kind)
const outcomes = (entries: readonly Entry[]) =>
  kindsOf(entries, 'run.terminal').map(
    entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome,
  )

// Everything sent to storage to freeze a history has to stay within its request limits, however many messages there are.
it('compacts a history of more than a thousand messages, and the session goes on over the fold', async () => {
  let asked = 0
  let last = ''
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      script: async given => {
        asked += 1
        last = given.asked.transcript
        return asked <= STEPS
          ? reply(helpCalls(asked), 'tool_calls')
          : reply({ content: `answer-${asked}` }, 'stop')
      },
    },
    async world => {
      const session = await world.startSession(ASKED)
      // Reading the whole history again and again costs more than the run itself.
      await pollUntil(
        'the last step of the long run',
        () => asked,
        times => times > STEPS,
      )
      await pollUntil(
        'the long run',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 1,
      )
      const typed = await world.cli(['send-input', '--session', session, '--text', '/compact'])
      expect(typed.status, typed.stderr).toBe(0)
      const history = await pollUntil(
        'the run that only compacts',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 2,
      )
      expect(outcomes(history)).toEqual(['completed', 'completed'])
      expect(kindsOf(history, 'message.tool')).toHaveLength(STEPS * CALLS_PER_STEP)
      expect(kindsOf(history, 'message.compaction')).toHaveLength(1)
      const before = last
      const more = await world.cli(['send-input', '--session', session, '--text', 'And now?'])
      expect(more.status, more.stderr).toBe(0)
      await pollUntil(
        'the run after the compaction',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 3,
      )
      expect(last).toContain(FOLDED)
      expect(last, 'what the person asked for').toContain(ASKED)
      expect(last.length).toBeLessThan(before.length / 2)
      expect(executionFailures(world.storageRoot)).toEqual([])
    },
  )
}, 900_000)
