// @module-tag slow
import { expect, it } from 'vitest'
import {
  coverablePrefix,
  decodeCompactionOutcome,
  type CompactionRequest,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
} from '../support/release-tree.ts'

const SUMMARY = 'long-history-summary-marker: what was said before is summed up here.'
const STEPS = 70
const CALLS_PER_STEP = 16

// A rules provider that sums up everything it may cover and keeps the protected entries and the person's words there.
function rulesExecutor(compactions: CompactionRequest[]) {
  return () => ({
    async advance(request: CompactionRequest, generation: unknown) {
      compactions.push(request)
      const history = request.input.history
      const coverable = coverablePrefix(history)
      const kept = coverable.filter(
        ref =>
          history.protected.includes(ref) ||
          history.entries.some(entry => entry.ref === ref && entry.message.role === 'user'),
      )
      const summary = { kind: 'text', id: 'summary', text: SUMMARY }
      const message = {
        role: 'compaction',
        id: request.input.outputMessageId,
        blocks: [{ ...summary, visibility: { toModel: true, toHuman: true } }],
        covers: { from: history.origin, to: coverable.at(-1) },
        retained: kept,
        derivation: generation,
      }
      const judged = decodeCompactionOutcome(JSON.stringify({ kind: 'completed', message }))
      if ('failure' in judged || judged.ok.kind !== 'completed')
        throw new Error(JSON.stringify(judged))
      return succeed({
        phase: 'terminal' as const,
        physical: 'settled' as const,
        outcome: judged.ok,
      })
    },
    cancel: async () => succeed('settled' as const),
  })
}

const provider = (compactions: CompactionRequest[]) => ({
  binding: {
    authority: 'release/rules',
    adoption: { owner: 'release-test', name: 'rules', revision: '1', digest: 'rules/1' },
  },
  inject: [],
  executor: rulesExecutor(compactions),
})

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
it('compacts a history of more than a thousand messages, and the session goes on over the summary', async () => {
  let asked = 0
  let last = ''
  const compactions: CompactionRequest[] = []
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      compactionProvider: provider(compactions),
      script: async given => {
        asked += 1
        last = given.asked.transcript
        return asked <= STEPS
          ? reply(helpCalls(asked), 'tool_calls')
          : reply({ content: `answer-${asked}` }, 'stop')
      },
    },
    async world => {
      const session = await world.startSession('Look at the help many times.')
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
      expect(compactions[0]?.input.history.entries.length).toBeGreaterThan(STEPS * CALLS_PER_STEP)
      expect(kindsOf(history, 'message.compaction')).toHaveLength(1)
      const more = await world.cli(['send-input', '--session', session, '--text', 'And now?'])
      expect(more.status, more.stderr).toBe(0)
      await pollUntil(
        'the run after the compaction',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 3,
      )
      expect(last).toContain(SUMMARY)
      expect(executionFailures(world.storageRoot)).toEqual([])
    },
  )
}, 900_000)
