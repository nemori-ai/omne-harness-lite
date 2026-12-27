// @module-tag slow
import { agentProtocol } from '@omne-harness/agent-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedTenant } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  sessionRef,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { treeOf } from '../media-intake/support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  sse,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { count, DRAFT, reminders, SENT_ON, WRITE } from './journey.ts'

const TAKEN_OVER = 'This session goes on with the work of an earlier session.'
const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const FIRST = `ORIGINAL-ANCHOR: keep tenant isolation and finish the task. ${PADDING}`
type Call = Readonly<{ id: string; tool: string; arguments: string }>
type GoalRead = Readonly<{
  outcome: string
  body?: { goal?: { state: { status: string } } | null }
}>

/** The agent fills its context until the round hands off; the one that goes on stops once, and works when sent on. */
function agentScript(before: Asked[], after: Asked[], strays: Asked[]): GatewayScript {
  return ({ asked }) => {
    const serving = { model: asked.model, provider: 'Moonshot AI' }
    const reply = (text: string | null, call?: Call) => ({
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        ...(text === null ? [] : [{ ...serving, choices: [{ delta: { content: text } }] }]),
        ...(call === undefined
          ? []
          : [
              {
                ...serving,
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: call.id,
                          type: 'function',
                          function: { name: call.tool, arguments: call.arguments },
                        },
                      ],
                    },
                  },
                ],
              },
            ]),
        {
          choices: [{ delta: {}, finish_reason: call === undefined ? 'stop' : 'tool_calls' }],
        },
      ]),
    })
    if (asked.mentions(BATON)) {
      after.push(asked)
      return asked.mentions(SENT_ON) && !asked.mentions(WRITE.id)
        ? reply(null, WRITE)
        : reply('done')
    }
    if (after.length > 0) {
      strays.push(asked)
      return reply('done')
    }
    before.push(asked)
    if (before.length > 90) throw new Error('the long conversation did not hand off')
    const unknown = JSON.stringify({ command: 'unknown-command', params: {} })
    return reply(`STEP ${String(before.length)}: ${PADDING}`, {
      id: `call_pad_${String(before.length)}`,
      tool: 'Ask',
      arguments: unknown,
    })
  }
}

const sessionsOf = async (tree: ReleaseTree): Promise<readonly string[]> => {
  const tenant = tenantOf(savedTenant(tree.home))
  const answer = await tree.clients.session['list-sessions']({ tenant, cursor: null })
  if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
  return (answer.body.sessions as readonly { session: string }[]).map(item => item.session)
}

it(
  'a goal goes on in the round after a handoff: the session stays the one it was, the round that handed off is not judged, and the next one is told of the goal before its first request, is sent on once and is judged against it',
  { timeout: 480_000 },
  async () => {
    const before: Asked[] = []
    const after: Asked[] = []
    const strays: Asked[] = []
    let loopAfter: unknown = null
    let seenLoop = async (): Promise<unknown> => null
    const script = answeringDecisions(agentScript(before, after, strays), async () => {
      if (after.length > 0) loopAfter ??= await seenLoop()
      return { criterion: after.some(asked => asked.mentions(WRITE.id)) ? 'holds' : 'fails' }
    })
    const options = {
      script,
      permission: 'bypass-permissions',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['message.system_reminder', 'session.opened'],
    }
    await onReleaseTree(options, async tree => {
      const tenant = tenantOf(savedTenant(tree.home))
      const { goal } = tree.clients
      const agents = createClient(
        agentProtocol,
        protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
      )
      const session = await tree.startSession(FIRST)
      seenLoop = () => agents['read-session-loop']({ tenant, session: sessionRef(session) })
      const set = await goal['write-goal']({
        tenant,
        session: sessionRef(session),
        operation: 'op-goal-handoff-1',
        proposal: { kind: 'set', draft: treeOf(DRAFT) },
        words: '把改动说明写进 CHANGELOG',
      } as never)
      expect(set).toMatchObject({ outcome: 'succeeded' })
      const read = async () =>
        (await goal['read-goal']({ tenant, session: sessionRef(session) })) as GoalRead
      const settled = await pollUntil(
        'the goal to settle',
        read,
        found => found.body?.goal?.state.status === 'settled',
      )
      const entries = await pollUntil(
        'both rounds to end',
        () => historyOf(tree, session),
        found => count(found, 'run.terminal') === 2,
      )

      expect(strays).toHaveLength(0)
      expect(await sessionsOf(tree)).toEqual([session])
      expect(count(entries, 'run.started')).toBe(2)
      const opened = entries.findIndex(entry => entry.kind === 'session.opened')
      const [ofFirst, ofNext] = [entries.slice(0, opened), entries.slice(opened)]
      const telling = (part: readonly Entry[], text: string) =>
        reminders(part).filter(words => words.includes(text)).length
      expect([ofFirst, ofNext].map(part => telling(part, SENT_ON))).toEqual([0, 1])
      expect([ofFirst, ofNext].map(part => telling(part, TAKEN_OVER))).toEqual([0, 1])
      expect(after[0]?.mentions(TAKEN_OVER)).toBe(true)
      expect(after[0]?.mentions(`Purpose: ${DRAFT.purpose}`)).toBe(true)
      expect(loopAfter).toMatchObject({
        outcome: 'succeeded',
        body: { loop: { attendance: 'unattended' } },
      })
      expect(settled).toMatchObject({
        outcome: 'succeeded',
        body: {
          goal: {
            state: { generation: 1, revision: 1, rounds: 1, outcome: { kind: 'achieved' } },
            history: [
              { revision: 1, words: '把改动说明写进 CHANGELOG', operation: 'op-goal-handoff-1' },
            ],
          },
        },
      })
    })
  },
)
