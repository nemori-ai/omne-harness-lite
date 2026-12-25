// @module-tag slow
import { expect, it } from 'vitest'
import {
  coverablePrefix,
  decodeCompactionOutcome,
  type CompactionRequest,
  type CompactionInput,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import {
  executionFailures,
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
} from '../support/release-tree.ts'
import type { SeenCompaction } from '../support/seen-compaction.ts'

const SUMMARY = 'compact-request-summary-marker: what was said before is summed up here.'
const TOOL = JSON.stringify({
  command: 'execute',
  intent: 'print a marker',
  params: { script: 'printf compact-request-tool' },
})

// A rules provider that sums up everything it may cover and keeps the protected entries and the person's words there.
function rulesExecutor(compactions: SeenCompaction[]) {
  return () => ({
    async advance(named: CompactionRequest, input: CompactionInput, generation: unknown) {
      const request = { ...named, input }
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

const provider = (compactions: SeenCompaction[]) => ({
  binding: {
    authority: 'release/rules',
    adoption: { owner: 'release-test', name: 'rules', revision: '1', digest: 'rules/1' },
  },
  inject: [],
  executor: rulesExecutor(compactions),
})

const servingOf = (asked: Asked) => ({
  model: asked.model,
})
const said = (asked: Asked, text: string) => ({
  status: 200,
  contentType: 'text/event-stream',
  body: sse([
    { ...servingOf(asked), choices: [{ delta: { content: text } }] },
    { choices: [{ delta: {}, finish_reason: 'stop' }] },
  ]),
})
const called = (asked: Asked) => {
  const call = { index: 0, id: 'call_shell_1', type: 'function' }
  const tool_calls = [{ ...call, function: { name: 'Shell', arguments: TOOL } }]
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: sse([
      { ...servingOf(asked), choices: [{ delta: { tool_calls } }] },
      { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
    ]),
  }
}

const kindsOf = (entries: readonly Entry[], kind: string) =>
  entries.filter(entry => entry.kind === kind)
const outcomes = (entries: readonly Entry[]) =>
  kindsOf(entries, 'run.terminal').map(
    entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome,
  )

it('typed while no run goes on, /compact compacts at once in a run that sends no request of the main loop', async () => {
  const requests: Asked[] = []
  const compactions: SeenCompaction[] = []
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      compactionProvider: provider(compactions),
      script: async ({ asked }) => {
        requests.push(asked)
        return said(asked, `answer-${requests.length}`)
      },
    },
    async world => {
      const session = await world.startSession('Say one word.')
      await pollUntil(
        'the first run',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 1,
      )
      expect(requests).toHaveLength(1)
      const typed = await world.cli(['send-input', '--session', session, '--text', '/compact'])
      expect(typed.status, typed.stderr).toBe(0)
      const history = await pollUntil(
        'the run that only compacts',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 2,
      )
      expect(outcomes(history)).toEqual(['completed', 'completed'])
      expect(compactions).toHaveLength(1)
      expect(kindsOf(history, 'message.compaction')).toHaveLength(1)
      expect(requests).toHaveLength(1)
      expect(executionFailures(world.storageRoot)).toEqual([])
      // The next words of the person are answered over the summary.
      const more = await world.cli(['send-input', '--session', session, '--text', 'And now?'])
      expect(more.status, more.stderr).toBe(0)
      await pollUntil(
        'the run after the compaction',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 3,
      )
      expect(requests).toHaveLength(2)
      expect(requests[1]?.transcript).toContain(SUMMARY)
      expect(compactions).toHaveLength(1)
    },
  )
}, 180_000)

it('typed while no run goes on and followed at once by more words, /compact compacts and the words are answered over the summary', async () => {
  const requests: Asked[] = []
  const compactions: SeenCompaction[] = []
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      compactionProvider: provider(compactions),
      script: async ({ asked }) => {
        requests.push(asked)
        return said(asked, `answer-${requests.length}`)
      },
    },
    async world => {
      const session = await world.startSession('Say one word.')
      await pollUntil(
        'the first run',
        () => historyOf(world, session),
        seen => outcomes(seen).length === 1,
      )
      for (const text of ['/compact', 'words-right-after']) {
        const typed = await world.cli(['send-input', '--session', session, '--text', text])
        expect(typed.status, typed.stderr).toBe(0)
      }
      const history = await pollUntil(
        'the compaction and the answer to the words after it',
        () => historyOf(world, session),
        seen =>
          outcomes(seen).length === kindsOf(seen, 'run.started').length &&
          requests.some(asked => asked.mentions('words-right-after')),
      )
      expect(new Set(outcomes(history))).toEqual(new Set(['completed']))
      expect(compactions).toHaveLength(1)
      expect(requests).toHaveLength(2)
      expect(requests[1]?.transcript).toContain(SUMMARY)
      expect(executionFailures(world.storageRoot)).toEqual([])
    },
  )
}, 180_000)

it('typed while a run goes on, /compact is acted on before the next request of that run, and the words queued keep their order', async () => {
  const requests: Asked[] = []
  const compactions: SeenCompaction[] = []
  const gate = Promise.withResolvers<void>()
  await onReleaseTree(
    {
      permission: 'bypass-permissions',
      collaboration: 'co-work',
      compactionProvider: provider(compactions),
      script: async ({ asked }) => {
        requests.push(asked)
        if (requests.length > 1) return said(asked, `answer-${requests.length}`)
        // The first reply waits until the person has typed, then calls a tool: one more request follows.
        await gate.promise
        return called(asked)
      },
    },
    async world => {
      const session = await world.startSession('Print the marker.')
      await pollUntil(
        'the first request',
        () => requests.length,
        count => count === 1,
      )
      for (const text of ['queued-alpha', '/compact', 'queued-beta']) {
        const typed = await world.cli(['send-input', '--session', session, '--text', text])
        expect(typed.status, typed.stderr).toBe(0)
      }
      gate.resolve()
      const history = await pollUntil(
        'the compaction and the end of every run',
        () => historyOf(world, session),
        seen =>
          kindsOf(seen, 'message.compaction').length === 1 &&
          outcomes(seen).length === kindsOf(seen, 'run.started').length &&
          requests.some(asked => asked.mentions('queued-beta')),
      )
      expect(compactions).toHaveLength(1)
      expect(new Set(outcomes(history))).toEqual(new Set(['completed']))
      // The request after the tool call is the next request of the run: it is sent over the summary.
      expect(requests[1]?.transcript).toContain(SUMMARY)
      const last = requests.at(-1)?.transcript ?? ''
      expect(last.indexOf('queued-alpha')).toBeGreaterThan(-1)
      expect(last.indexOf('queued-beta')).toBeGreaterThan(last.indexOf('queued-alpha'))
      const logged = JSON.stringify(kindsOf(history, 'message.user'))
      expect(logged.indexOf('queued-beta')).toBeGreaterThan(logged.indexOf('queued-alpha'))
      expect(logged).not.toContain('/compact')
      expect(executionFailures(world.storageRoot)).toEqual([])
    },
  )
}, 180_000)
