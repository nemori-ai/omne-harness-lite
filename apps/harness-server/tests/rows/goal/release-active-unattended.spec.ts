// @module-tag slow
import { agentProtocol } from '@omne-harness/agent-protocol'
import { createClient } from '@omne-harness/sdk/core'
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { savedTenant } from '../../r9/support.ts'
import {
  originOf,
  protocolTransport,
  savedCredentials,
  sessionRef,
  tenantOf,
} from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
} from '../../support/release-tree.ts'
import { saidIn as blockIn } from '../../support/reminder-blocks.ts'
import { treeOf } from '../media-intake/support.ts'
import { reminders } from './journey.ts'

const ASK_CALL = {
  id: 'call_ask_during_goal',
  tool: 'Ask',
  arguments: JSON.stringify({
    command: 'ask',
    params: {
      questions: [{ title: 'Should I continue?', options: [{ label: 'Yes' }, { label: 'No' }] }],
    },
  }),
}

const DRAFT = {
  purpose: '验证有人值守目标激活后走无人值守环且阻断主动问人',
  criteria: [
    {
      statement: '跑完检查命令',
      evidence: { kind: 'command', command: 'echo goal-done' },
      pass: { kind: 'exit-zero' },
    },
  ],
}

describe('an active goal in an attended session on the release tree', () => {
  it(
    'replaces the loop with its unattended graph, closes Ask while keeping human input and panel controls open, includes progress summary on continue, and restores attended loop once paused',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      const requests: Asked[] = []
      const script = toolCallsByRequest(asked => {
        requests.push(asked)
        if (!asked.mentions('call_ask_during_goal')) return [ASK_CALL]
        if (asked.mentions('human follow-up note') && !asked.mentions('call_finish_cmd')) {
          return [
            {
              id: 'call_finish_cmd',
              tool: 'Shell',
              arguments: JSON.stringify({
                command: 'execute',
                intent: 'run declared check command',
                params: { script: 'echo goal-done' },
              }),
            },
          ]
        }
        return []
      })

      await onReleaseTree(
        {
          script,
          permission: 'bypass-permissions',
          collaboration: 'co-work',
          extraHistoryKinds: ['message.system_reminder', 'run.terminal'],
        },
        async tree => {
          const created = await tree.cli([
            'create-session',
            '--definition',
            'general-purpose',
            '--model',
            'anthropic/claude-sonnet-5.6',
          ])
          expect(created.status, created.stderr).toBe(0)
          const session = String(
            (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
          )
          const tenant = tenantOf(savedTenant(tree.home))
          const where = { tenant, session: sessionRef(session) }
          const agentClient = createClient(
            agentProtocol,
            protocolTransport(originOf(tree.port), savedCredentials(tree.home)),
          )

          const set = await tree.clients.goal['write-goal']({
            ...where,
            operation: 'op-active-unattended-1',
            proposal: { kind: 'set', draft: treeOf(DRAFT) },
            words: null,
          } as never)
          expect(set).toMatchObject({ outcome: 'succeeded' })

          await pollUntil(
            'goal paused after identical sight on second stop attempt',
            async () => tree.clients.goal['read-goal'](where as never),
            ans =>
              (ans as { body?: { goal?: { state?: { status?: string } } } }).body?.goal?.state
                ?.status === 'paused',
          )

          const resultsSoFar = toolResults(await historyOf(tree, session))
          expect(resultsSoFar[0]).toContain(
            'Ask: the command "ask" is not available here: an active goal drives without asking the person',
          )
          expect(blockIn(requests[0], 'goal.examining')).toEqual({
            examining: false,
            closed: [
              {
                tool: 'Ask',
                command: 'ask',
                reason: 'an active goal drives without asking the person',
              },
              {
                tool: 'Ask',
                command: 'form',
                reason: 'an active goal drives without asking the person',
              },
              {
                tool: 'Goal',
                command: 'brief',
                reason: 'this session does not examine for a goal',
              },
              {
                tool: 'Goal',
                command: 'submit',
                reason: 'this session does not examine for a goal',
              },
              {
                tool: 'Browser',
                command: 'handoff',
                reason: 'an active goal drives without asking the person',
              },
            ],
          })

          const continueNotes = reminders(await historyOf(tree, session)).filter(text =>
            text.includes('You were about to stop'),
          )
          expect(continueNotes[0]).toContain('Progress: criteria 0/1 holding')

          const pausedIdleLoop = await agentClient['read-session-loop']({ tenant, session })
          expect(pausedIdleLoop).toMatchObject({ outcome: 'succeeded' })
          const idleText = JSON.stringify(pausedIdleLoop)
          expect(idleText).toContain('wait_person')

          const resumed = await tree.clients.goal['command-goal']({
            ...where,
            generation: 1,
            command: { kind: 'resume' },
          } as never)
          expect(resumed).toMatchObject({ outcome: 'succeeded' })

          const humanSent = await tree.cli([
            'send-input',
            '--session',
            session,
            '--text',
            'human follow-up note',
          ])
          expect(humanSent.status, humanSent.stderr).toBe(0)

          await pollUntil(
            'goal settled achieved after human message and declared command',
            async () => tree.clients.goal['read-goal'](where as never),
            ans =>
              (ans as { body?: { goal?: { state?: { status?: string } } } }).body?.goal?.state
                ?.status === 'settled',
          )

          const finalGoal = await tree.clients.goal['read-goal'](where as never)
          expect(finalGoal).toMatchObject({
            outcome: 'succeeded',
            body: { goal: { state: { status: 'settled', outcome: { kind: 'achieved' } } } },
          })
        },
      )
    },
  )
})
