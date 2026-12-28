// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import { savedTenant } from '../r9/support.ts'
import { sessionRef, tenantOf } from '../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../support/release-tree.ts'
import { userMessageId } from '@omne-harness/session-protocol'
import type { JsonValue } from '@omne-harness/json-text'
import { agentCompactionKey } from '@omne-harness/agent-cordis-contract/cordis'
import type { ContextCompaction } from '@omne-harness/agent-contract'

const ANCHOR = 'ORIGINAL-ANCHOR-zebraquill: keep tenant isolation and finish the task.'
const PADDING = 'memo '.repeat(8_000)
const FIRST = `${ANCHOR} ${PADDING}`

type Send = Parameters<ReleaseTree['clients']['session']['send-input']>[0]
type Searched = Readonly<{
  status: number | null
  outcome: string | undefined
  hits: readonly Readonly<{ session: string; position: string; kind: string }>[]
  complete: boolean | undefined
}>
function tagged(value: unknown): JsonValue {
  if (value === null || value === undefined) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tagged) }
  if (typeof value === 'object')
    return {
      kind: 'object',
      entries: Object.entries(value as Record<string, unknown>).map(([key, member]) => ({
        key,
        value: tagged(member),
      })),
    }
  return { kind: 'null' }
}

const count = (entries: readonly Entry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length
const outcomesOf = (entries: readonly Entry[]) =>
  entries.flatMap(({ kind, payload }) =>
    kind === 'run.terminal' ? [(payload['terminal'] as { outcome: string }).outcome] : [],
  )

async function search(
  run: (argv: readonly string[]) => Promise<{ status: number | null; stdout: string }>,
  ...argv: string[]
): Promise<Searched> {
  const ran = await run(['search', ...argv, '--json'])
  const printed = JSON.parse(ran.stdout || '{}') as {
    outcome?: string
    body?: { hits?: Searched['hits']; complete?: boolean }
  }
  return {
    status: ran.status,
    outcome: printed.outcome,
    hits: printed.body?.hits ?? [],
    complete: printed.body?.complete,
  }
}

it(
  'compacts with zero model calls, goes on across three handoffs in one session, answers what came meanwhile once, and never searches a baton by default',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const state = {
      main: [] as Asked[],
      summaries: [] as Asked[],
      draining: false,
    }
    const script: GatewayScript = ({ asked }) => {
      const serving = { model: asked.model, provider: 'Moonshot AI' }
      if (asked.mentions('Summarize the conversation so far')) {
        state.summaries.push(asked)
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            { ...serving, choices: [{ delta: { content: 'unexpected model summary' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]),
        }
      }
      state.main.push(asked)
      if (state.draining)
        return {
          status: 200,
          contentType: 'text/event-stream',
          body: sse([
            { ...serving, choices: [{ delta: { content: 'handoff-complete' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]),
        }
      const content = `STEP ${String(state.main.length)}: ${PADDING}`
      const events: unknown[] = []
      for (let start = 0; start < content.length; start += 50_000)
        events.push({
          ...serving,
          choices: [{ delta: { content: content.slice(start, start + 50_000) } }],
        })
      events.push({
        ...serving,
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: `call_${String(state.main.length)}`,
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
      events.push({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      return { status: 200, contentType: 'text/event-stream', body: sse(events) }
    }

    // One result may be unacknowledged while the next turn asks for the model.
    const exitCode = await onReleaseTree(
      {
        permission: 'bypass-permissions',
        collaboration: 'co-work',
        model: 'moonshotai/kimi-k2.7-code',
        compactionTriggerPercent: '20',
        unacknowledgedResults: 8,
        extraHistoryKinds: [
          'session.handed-off',
          'session.opened',
          'intake.routed',
          'run.batch-taken',
        ],
        script,
      },
      async tree => {
        const session = await tree.startSession(FIRST)
        const tenant = tenantOf(savedTenant(tree.home))
        let probes = 0
        const sentProbes: string[] = []
        const sendProbe = async () => {
          const id = `probe-${String(probes)}`
          probes += 1
          const answer = await tree.clients.session['send-input']({
            tenant,
            session: sessionRef(session),
            acceptId: id,
            inputId: id,
            message: tagged({
              id: await userMessageId(id),
              role: 'user',
              blocks: [
                {
                  kind: 'text',
                  id: `blk-${id}`,
                  visibility: { toHuman: true, toModel: true },
                  text: `PENDING-PROBE-${id}`,
                },
              ],
            }),
          } as unknown as Send)
          if (answer.outcome === 'succeeded') sentProbes.push(id)
        }

        // A message that arrives while the session compacts is not taken yet: a Run after the handoff takes it.
        type Inspect = ContextCompaction<unknown>['inspect']
        const compaction: { inspect: Inspect } | undefined = tree.scope.get(agentCompactionKey)
        if (compaction === undefined) throw new Error('the release has no compaction service')
        const inspect: Inspect = compaction.inspect.bind(compaction)
        const gated = new Set<string>()
        compaction.inspect = async input => {
          const answer = await inspect(input)
          const found = 'ok' in answer && answer.ok.kind === 'found' ? answer.ok.state : null
          const advised = found?.phase === 'terminal' && found.outcome.kind === 'handoff-advised'
          if (!advised || probes >= 3 || gated.has(input.ref.task)) return answer
          gated.add(input.ref.task)
          await sendProbe()
          return answer
        }

        await pollUntil(
          'three handoffs',
          () => historyOf(tree, session),
          entries => count(entries, 'session.opened') >= 3,
        )
        expect(state.summaries).toEqual([])
        expect(state.main.length).toBeGreaterThan(10)
        state.draining = true

        const entries = await pollUntil(
          'the last Run to end',
          () => historyOf(tree, session),
          seen => outcomesOf(seen).at(-1) === 'completed',
        )
        const handoffs = count(entries, 'session.opened')
        expect(count(entries, 'session.handed-off')).toBe(handoffs)
        expect(outcomesOf(entries).filter(outcome => outcome === 'handed-off')).toHaveLength(
          handoffs,
        )
        expect(count(entries, 'message.compaction')).toBeGreaterThanOrEqual(10)
        const listed = await tree.clients.session['list-sessions']({ tenant, cursor: null })
        expect(listed.outcome === 'succeeded' && listed.body.sessions).toEqual([
          expect.objectContaining({ session, attendance: 'attended' }),
        ])

        // Every input is taken by one Run, once: the first words, those sent on the way, and what goes on after each handoff.
        const routed = entries.flatMap(({ kind, payload }) =>
          kind === 'intake.routed' ? [String(payload['input'])] : [],
        )
        const taken = entries.flatMap(({ kind, payload }) =>
          kind === 'run.batch-taken'
            ? (payload['batch'] as { ordered: readonly string[] }).ordered
            : [],
        )
        expect(sentProbes).toHaveLength(3)
        expect(routed).toHaveLength(1 + sentProbes.length + handoffs)
        expect(taken.toSorted()).toEqual(routed.toSorted())

        const anchorSearch = await search(tree.cli, '--exact', 'zebraquill')
        expect(anchorSearch, JSON.stringify(anchorSearch)).toMatchObject({
          status: 0,
          outcome: 'succeeded',
          complete: true,
        })
        expect(anchorSearch.hits.length).toBeGreaterThan(0)
        expect(anchorSearch.hits.every(hit => hit.kind === 'message.user')).toBe(true)
        expect(anchorSearch.hits.every(hit => hit.session === session)).toBe(true)

        const batonSearch = await search(tree.cli, '--exact', 'OMNE_CONTINUITY_BATON_V1')
        expect(batonSearch, JSON.stringify(batonSearch)).toMatchObject({
          status: 0,
          outcome: 'succeeded',
          complete: true,
          hits: [],
        })
      },
    )
    expect(exitCode).toBe(0)
  },
)
