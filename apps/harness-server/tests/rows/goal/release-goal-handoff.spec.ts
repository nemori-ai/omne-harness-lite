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
import { FILED, misfiled } from '../../support/session-columns.ts'

const TAKEN_OVER = 'This session goes on with the work of an earlier session.'
const BATON = 'OMNE_CONTINUITY_BATON_V1'
const PADDING = 'memo '.repeat(8_000)
const FIRST = `ORIGINAL-ANCHOR: keep tenant isolation and finish the task. ${PADDING}`
type Call = Readonly<{ id: string; tool: string; arguments: string }>
type GoalRead = Readonly<{
  outcome: string
  body?: { goal?: { state: { status: string } } | null }
}>
type Item = Readonly<{ session: string; relation?: string | null; origin?: string | null }>

/** The agent fills its context until the session hands off; the successor stops once, and works when sent on. */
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

const sessionsOf = async (tree: ReleaseTree): Promise<readonly Item[]> => {
  const tenant = tenantOf(savedTenant(tree.home))
  const answer = await tree.clients.session['list-sessions']({ tenant, cursor: null })
  return answer.outcome === 'succeeded' ? (answer.body.sessions as readonly Item[]) : []
}

it(
  'a goal goes on in the session that takes the work over: the origin runs no further round, and the successor is told of the same goal before its first request, is sent on once and is judged against it',
  { timeout: 480_000 },
  async () => {
    const before: Asked[] = []
    const after: Asked[] = []
    const strays: Asked[] = []
    let loopOfSuccessor: unknown = null
    let seenLoop = async (): Promise<unknown> => null
    const script = answeringDecisions(agentScript(before, after, strays), async () => {
      if (after.length > 0) loopOfSuccessor ??= await seenLoop()
      return { criterion: after.some(asked => asked.mentions(WRITE.id)) ? 'holds' : 'fails' }
    })
    const options = {
      script,
      permission: 'bypass-permissions',
      model: 'moonshotai/kimi-k2.7-code',
      compactionTriggerPercent: '20',
      unacknowledgedResults: 8,
      extraHistoryKinds: ['message.system_reminder', 'session.handed-off'],
    }
    await onReleaseTree(options, async tree => {
      const tenant = tenantOf(savedTenant(tree.home))
      const { goal } = tree.clients
      const agents = createClient(
        agentProtocol,
        protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
      )
      const session = await tree.startSession(FIRST)
      const successorOf = async () =>
        (await sessionsOf(tree)).find(item => item.origin === session)?.session ?? ''
      seenLoop = async () =>
        agents['read-session-loop']({ tenant, session: sessionRef(await successorOf()) })
      const set = await goal['write-goal']({
        tenant,
        session: sessionRef(session),
        operation: 'op-goal-handoff-1',
        proposal: { kind: 'set', draft: treeOf(DRAFT) },
        words: '把改动说明写进 CHANGELOG',
      } as never)
      expect(set).toMatchObject({ outcome: 'succeeded' })
      const successor = await pollUntil('the session to hand off', successorOf, id => id !== '')
      const read = async (at: string) =>
        (await goal['read-goal']({ tenant, session: sessionRef(at) })) as GoalRead
      const settled = await pollUntil(
        'the goal to settle',
        () => read(successor),
        found => found.body?.goal?.state.status === 'settled',
      )
      const quiet = (entries: readonly Entry[]) =>
        count(entries, 'run.started') === count(entries, 'run.terminal')
      const [origin, next] = await pollUntil(
        'both sessions to be quiet',
        async () => [await historyOf(tree, session), await historyOf(tree, successor)] as const,
        histories => histories.every(quiet),
      )

      expect(strays).toHaveLength(0)
      expect([origin, next].map(entries => count(entries, 'run.started'))).toEqual([1, 1])
      const sentOn = (entries: readonly Entry[]) =>
        reminders(entries).filter(text => text.includes(SENT_ON)).length
      expect([origin, next].map(sentOn)).toEqual([0, 1])
      expect(after[0]?.mentions(TAKEN_OVER)).toBe(true)
      expect(after[0]?.mentions(`Purpose: ${DRAFT.purpose}`)).toBe(true)
      expect(reminders(next).filter(text => text.includes(TAKEN_OVER))).toHaveLength(1)
      expect(loopOfSuccessor).toMatchObject({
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
      expect(await read(session)).toEqual(settled)
      expect(misfiled(tree.storageRoot, { origin: session, successor })).toEqual(FILED)
    })
  },
)
