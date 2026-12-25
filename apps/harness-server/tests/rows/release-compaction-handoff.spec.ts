// @module-tag slow
import { expect, it } from 'vitest'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import { savedTenant } from '../r9/support.ts'
import { readHistoryPage, sessionRef, tenantOf } from '../support/protocol-clients.ts'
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
import { sessionContinuityKey } from '@omne-harness/session-cordis-contract/cordis'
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
type SessionItem = Readonly<{
  session: string
  relation?: string | null
  origin?: string | null
  attendance?: string | null
  definition?: string | null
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

const compactionsOf = (entries: readonly Entry[]): number =>
  entries.filter(entry => entry.kind === 'message.compaction').length

const handedOffOf = (entries: readonly Entry[]) =>
  entries.flatMap(entry => {
    if (entry.kind !== 'session.handed-off') return []
    const successor = entry.payload['successor']
    const forwarded = entry.payload['forwarded']
    return [
      {
        successor: typeof successor === 'string' ? successor : '',
        forwarded: Array.isArray(forwarded) ? forwarded.map(String) : [],
      },
    ]
  })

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
  'compacts with zero model calls, hands off across three generations, forwards pending input and never searches a baton by default',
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
        extraHistoryKinds: ['session.handed-off', 'intake.routed'],
        script,
      },
      async tree => {
        const root = await tree.startSession(FIRST)
        const tenant = tenantOf(savedTenant(tree.home))
        let probes = 0
        const sentProbes: string[] = []
        const sendProbe = async (session: string) => {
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

        const list = async (): Promise<readonly SessionItem[]> => {
          const answer = await tree.clients.session['list-sessions']({ tenant, cursor: null })
          return answer.outcome === 'succeeded'
            ? (answer.body.sessions as readonly SessionItem[])
            : []
        }
        const currentOf = (sessions: readonly SessionItem[]): SessionItem | undefined => {
          const origins = new Set(sessions.map(item => item.origin))
          return sessions.find(item => !origins.has(item.session))
        }
        const readAll = async () => {
          const sessions = await list()
          const histories = new Map<string, readonly Entry[]>()
          for (const item of sessions)
            histories.set(item.session, await historyOf(tree, item.session))
          const handoffs = [...histories.values()].flatMap(handedOffOf)
          const compactions = [...histories.values()].reduce(
            (sum, entries) => sum + compactionsOf(entries),
            0,
          )
          return { sessions, histories, handoffs, compactions }
        }

        // A message that arrives while the session compacts is not taken yet: the handoff carries it over.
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
          const current = currentOf(await list())
          if (current !== undefined) await sendProbe(current.session)
          return answer
        }

        const observation = await pollUntil(
          'three handoff generations',
          async () => {
            const sessions = await list()
            return {
              sessions: sessions.map(item => ({
                session: item.session,
                relation: item.relation ?? null,
                origin: item.origin ?? null,
              })),
              handoffs: sessions.filter(item => item.relation === 'handoff').length,
              probes,
              summaries: state.summaries.length,
              main: state.main.length,
            }
          },
          seen => seen.handoffs >= 3 && seen.summaries === 0,
        )

        expect(observation.summaries, JSON.stringify(observation)).toBe(0)
        expect(observation.main).toBeGreaterThan(10)
        state.draining = true

        await pollUntil(
          'the last Run to end',
          async () => {
            const current = currentOf(await list())
            const tail =
              current === undefined
                ? null
                : await readHistoryPage(
                    tree.clients,
                    savedTenant(tree.home),
                    current.session,
                    '32768',
                    'backward',
                  )
            const entries = tail?.outcome === 'succeeded' ? tail.body.entries : []
            return {
              ended:
                entries.some(entry => entry.kind === 'run.terminal') &&
                entries.some(
                  entry =>
                    entry.kind === 'message.assistant' &&
                    JSON.stringify(entry.payload).includes('handoff-complete'),
                ),
            }
          },
          seen => seen.ended,
        )

        const read = await readAll()
        const handoffSessions = read.sessions.filter(item => item.relation === 'handoff')
        expect(handoffSessions.length).toBeGreaterThanOrEqual(3)
        const chain: string[] = [root]
        for (let at = 0; at < 3; at += 1) {
          const next = handoffSessions.find(item => item.origin === chain.at(-1))
          expect(next, `a handoff session originates from ${chain.at(-1)}`).toBeDefined()
          expect(next?.attendance).toBe('attended')
          expect(next?.definition).toBe('general-purpose')
          chain.push(next!.session)
        }
        expect(read.compactions).toBeGreaterThanOrEqual(10)

        for (let at = 0; at < 3; at += 1) {
          const handoffs = handedOffOf(read.histories.get(chain[at]!) ?? [])
          expect(handoffs.map(item => item.successor)).toEqual([chain[at + 1]])
        }
        // Every message sent while a Run of the chain went on reaches a later generation, whether
        // the handoff took it at once or it was still with the Run that handed off (#2379).
        const routedOf = (session: string, destination?: string) =>
          (read.histories.get(session) ?? []).flatMap(entry => {
            const id = entry.payload['input']
            if (entry.kind !== 'intake.routed' || typeof id !== 'string') return []
            return destination === undefined || entry.payload['destination'] === destination
              ? [id]
              : []
          })
        const earlier = new Set<string>()
        const sentDuring: string[] = []
        for (const session of chain.slice(0, 3)) {
          sentDuring.push(...routedOf(session, 'current-run').filter(id => !earlier.has(id)))
          for (const id of routedOf(session)) earlier.add(id)
        }
        const accepted = new Set(chain.slice(1).flatMap(session => routedOf(session)))
        expect(sentDuring.length, JSON.stringify({ probes: sentProbes })).toBeGreaterThan(0)
        expect(sentDuring.filter(id => !accepted.has(id))).toEqual([])

        // What an external row that judges by session learns (#2438): the later generations continue
        // the earlier ones, never the other way round, and nothing is told about any other session.
        const continuity = tree.scope.get(sessionContinuityKey)
        if (continuity === undefined) throw new Error('the release has no continuity read')
        const asked = async (origin: string, session: string, of = savedTenant(tree.home)) =>
          (await continuity.read({ tenant: of, origin, session })).kind
        expect(await asked(chain[0]!, chain[1]!)).toBe('continues')
        expect(await asked(chain[0]!, chain[3]!)).toBe('continues')
        expect(await asked(chain[2]!, chain[3]!)).toBe('continues')
        expect(await asked(chain[3]!, chain[0]!)).toBe('not')
        expect(await asked(chain[0]!, chain[0]!)).toBe('not')
        expect(await asked(chain[0]!, 'ses_no_such_session')).toBe('not')
        expect(await asked(chain[0]!, chain[3]!, 'not a tenant')).toBe('not')

        const anchorSearch = await search(tree.cli, '--text', 'zebraquill')
        expect(anchorSearch, JSON.stringify(anchorSearch)).toMatchObject({
          status: 0,
          outcome: 'succeeded',
          complete: true,
        })
        expect(anchorSearch.hits.length).toBeGreaterThan(0)
        expect(anchorSearch.hits.every(hit => hit.kind === 'message.user')).toBe(true)
        expect(anchorSearch.hits.map(hit => hit.session)).toContain(root)
        expect(anchorSearch.hits.every(hit => chain.includes(hit.session))).toBe(true)

        const batonSearch = await search(tree.cli, '--text', 'OMNE_CONTINUITY_BATON_V1')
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
