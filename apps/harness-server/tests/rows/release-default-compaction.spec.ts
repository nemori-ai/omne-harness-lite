// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import { historyOf, onReleaseTree, pollUntil } from '../support/release-tree.ts'
import type { HistoryEntry } from '../support/protocol-clients.ts'
import { observeCompactionFailures } from '../support/compaction-observation.ts'
import { decodeCompactionOutcome } from '@omne-harness/agent-contract'

const FIRST =
  'FIRST: Harbor investigation decisions: tenant isolation is mandatory. ' +
  'The compaction contract belongs to Agent and its provider is injected with Cordis. ' +
  'The contract file is packages/agent/agent-contract/src/compaction.ts. ' +
  'Keep the original operation compaction-task-42 when reconciling an unknown result. ' +
  'Remaining work: add cancellation recovery tests before release. Never replay already compressed prefixes. ' +
  'memo '.repeat(12_000)
const ASKED =
  'Investigate and finish the original task. Never touch the release branch without asking me.'
const sse = (events: readonly unknown[]) =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

it(
  'runs the default folded provider with no summary model call and resumes the same Run after its compaction',
  { timeout: 240_000 },
  async () => {
    const main: Asked[] = []
    const summaries: Asked[] = []
    let compacted = false
    // One result may be unacknowledged while the next turn asks for the model.
    await onReleaseTree(
      {
        permission: 'bypass-permissions',
        collaboration: 'co-work',
        compactionTriggerPercent: '20',
        unacknowledgedResults: 8,
        script: ({ asked }) => {
          const serving = { model: asked.model }
          if (asked.mentions('Summarize the conversation so far for a later request')) {
            summaries.push(asked)
            return {
              status: 200,
              contentType: 'text/event-stream',
              body: sse([
                { ...serving, choices: [{ delta: { content: 'unexpected model summary' } }] },
                { choices: [{ delta: {}, finish_reason: 'stop' }] },
              ]),
            }
          }
          main.push(asked)
          if (main.length > 25) throw new Error('the long conversation did not trigger compaction')
          const continuing = !compacted
          const content = continuing
            ? main.length === 1
              ? FIRST
              : `STEP ${main.length}: ` + 'memo '.repeat(12_000)
            : 'original-task-complete'
          const events: unknown[] = []
          for (let start = 0; start < content.length; start += 50_000)
            events.push({
              ...serving,
              choices: [{ delta: { content: content.slice(start, start + 50_000) } }],
            })
          if (continuing)
            events.push({
              ...serving,
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: `call_${main.length}`,
                        type: 'function',
                        function: {
                          name: 'Ask',
                          arguments: JSON.stringify({ command: 'unknown-command', params: {} }),
                        },
                      },
                    ],
                  },
                },
              ],
            })
          events.push({
            choices: [{ delta: {}, finish_reason: continuing ? 'tool_calls' : 'stop' }],
          })
          return { status: 200, contentType: 'text/event-stream', body: sse(events) }
        },
      },
      async world => {
        const failures = observeCompactionFailures(world.scope)
        const session = await world.startSession(ASKED)
        let history: readonly HistoryEntry[] = []
        const observation = await pollUntil(
          'default compaction and Run completion',
          async () => {
            history = await historyOf(world, session)
            if (history.some(entry => entry.kind === 'message.compaction')) compacted = true
            return {
              kinds: history.map(entry => entry.kind),
              main: main.length,
              summaries: summaries.length,
              failures,
            }
          },
          observation => observation.kinds.includes('run.terminal'),
        )
        expect(observation.kinds, JSON.stringify(observation)).toContain('run.terminal')
        expect(main.length).toBeGreaterThan(3)
        expect(main.length).toBeLessThanOrEqual(25)
        expect(summaries).toHaveLength(0)
        const retried = failures.filter(
          item =>
            item.operation === 'agentLoopJournal.appendLoop' &&
            (item.failure as { kind?: string } | null)?.kind === 'changed',
        )
        expect(
          failures.filter(item => !retried.includes(item)),
          JSON.stringify(failures),
        ).toEqual([])
        const entry = history.find(entry => entry.kind === 'message.compaction')
        const decoded = decodeCompactionOutcome(
          JSON.stringify({ kind: 'completed', message: entry?.payload['message'] }),
        )
        if ('failure' in decoded || decoded.ok.kind !== 'completed')
          throw new Error('no legal adopted compaction message')
        const summary = decoded.ok.message.blocks
          .flatMap(block => (block.kind === 'text' ? [block.text] : []))
          .join('\n')
        expect(summary).toContain('[OMNE_WZ_SPINE_V3]')
        expect(summary).toMatch(/\[OMNE_FOLD_META epoch=1 /)
        expect(summary, 'what the agent concluded').toContain('tenant isolation is mandatory')
        const acts = summary.match(/Ask unknown-command->\w+/gu)
        expect(new Set(acts), 'a refused call is told as one').toEqual(
          new Set(['Ask unknown-command->err']),
        )
        // The script sees the compaction a poll later, so a step or two may follow the first request that carries it.
        const told = main.map(asked => asked.transcript)
        const first = told.findIndex(transcript => transcript.includes(summary))
        expect(first).toBeGreaterThan(0)
        const [before, after] = told.slice(first - 1, first + 1) as [string, string]
        expect(Buffer.byteLength(after)).toBeLessThan(Buffer.byteLength(before))
        expect(after).toContain(summary)
        expect(after, 'what the person asked for').toContain(ASKED)
        expect(after).not.toContain(FIRST)
        expect(history.filter(entry => entry.kind === 'message.compaction')).toHaveLength(1)
        expect(history.filter(entry => entry.kind === 'run.started')).toHaveLength(1)
        expect(history.filter(entry => entry.kind === 'run.terminal')).toHaveLength(1)
        expect(JSON.stringify(history)).toContain(FIRST)
        expect(JSON.stringify(history)).toContain('original-task-complete')
      },
    )
  },
)
