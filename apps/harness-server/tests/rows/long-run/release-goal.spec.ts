// @module-tag slow
// While a goal drives a conversation the agent still asks the person, on a card behind the work; where nobody is there, no card is made.
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import {
  answerWith,
  historyOf,
  onReleaseTree,
  pollUntil,
  toolResults,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { partInput, sessionNamed, systemPart } from '../../support/system-part.ts'
import { answerCard, endedRuns, pendingCard } from '../authorization/release-flow-support.ts'
import { treeOf } from '../media-intake/support.ts'
import { letsItOpen, OPENS, records, waits } from './journey.ts'

const DRAFT = {
  purpose: '把首页弄快',
  criteria: [
    {
      statement: '跑完检查命令',
      evidence: { kind: 'command', command: 'echo goal-done' },
      pass: { kind: 'exit-zero' },
    },
  ],
}
const CHECKS: ScriptedToolCall = {
  id: 'call-check',
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'run the check',
    params: { script: 'echo goal-done' },
  }),
}
const ASKS: ScriptedToolCall = {
  id: 'call-ask',
  tool: 'Ask',
  arguments: JSON.stringify({
    command: 'ask',
    params: { questions: [{ title: '接着做吗？', options: [{ label: '是' }, { label: '否' }] }] },
  }),
}
const PARKED = [
  waits('call-park-1', 'R1', { event: '定稿' }),
  waits('call-park-2', 'R2', { event: '定稿' }),
]
const QUESTION = { question: '登录用哪一种？', options: ['短信', '邮箱'], ifNoAnswer: '先做短信' }
const ASKED_BY = {
  wait: waits('call-person', 'R1', { person: QUESTION }),
  record: records('call-person', { words: [], drops: ['R1'] }),
}

const DROPS = { ...ASKED_BY.record, id: 'call-drop' }

/** An agent that makes these calls in turn. It thinks over the step `held` until it is let go. */
function heldAgent(steps: readonly (readonly ScriptedToolCall[])[], held: number) {
  const requests: Asked[] = []
  const gate = Promise.withResolvers<void>()
  const script = async ({ asked }: { asked: Asked }) => {
    const at = requests.push(asked) - 1
    if (at === held) await gate.promise
    return answerWith(asked, steps[at] ?? [])
  }
  return { requests, script, letGo: () => gate.resolve() }
}

function goalIn(tree: ReleaseTree, session: string) {
  const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
  const { goal } = tree.clients
  return {
    async set() {
      const proposal = { kind: 'set', draft: treeOf(DRAFT) }
      const written = { ...where, operation: 'op-goal', proposal, words: null }
      expect(await goal['write-goal'](written as never)).toMatchObject({ outcome: 'succeeded' })
    },
    async status() {
      const read = (await goal['read-goal'](where as never)) as {
        body?: { goal?: { state?: { status?: string } } }
      }
      return read.body?.goal?.state?.status
    },
  }
}

it.each([
  ['a question', 'wait', 'answered while the goal goes on', null, '短信'],
  ['a question', 'wait', 'answered after the goal was met', null, '短信'],
  ['a drop', 'record', 'answered while the goal goes on', 'let', 'the person let it be so'],
] as const)(
  '%s, asked with %s while a goal drives, is on a card that Ask could not have made; %s, the answer reaches the agent',
  { timeout: 120_000 },
  async (_what, command, when, option, told) => {
    const { requests, script, letGo } = heldAgent(
      [[OPENS], PARKED, [], [ASKS, ASKED_BY[command]], [CHECKS], []],
      4,
    )
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const session = await tree.startSession('把首页弄快，要做好几天', 'general-purpose')
      await letsItOpen(tree, session)
      await endedRuns(tree, session, 1)
      const goal = goalIn(tree, session)
      await goal.set()

      const card = await pendingCard(tree, session, 'what only the person can say')
      await pollUntil(
        'the agent to go on beside the card',
        async () => requests.length,
        count => count > 4,
      )
      expect(await goal.status()).toBe('active')
      expect(toolResults(await historyOf(tree, session)).join('\n')).toContain(
        'an active goal drives without asking the person',
      )

      const chosen = option ?? card.question.options[0]!.id
      const answer = () => answerCard(tree, card, ['--option', chosen], 'reply-goal')
      if (when === 'answered while the goal goes on') await answer()
      letGo()
      await pollUntil('the goal to be met', goal.status, status => status === 'settled')
      if (when === 'answered after the goal was met') {
        expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toHaveLength(1)
        await answer()
      }
      await pollUntil(
        'the answer to reach the agent',
        async () => requests.some(({ transcript }) => transcript.includes(told)),
        reached => reached,
      )
      expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
    })
  },
)

it(
  'where nobody is there, neither command makes a card, whether or not the person opened the book',
  { timeout: 120_000 },
  async () => {
    const { script } = heldAgent(
      [
        [],
        [records('call-write', { words: 'new', asks: ['首页快'] })],
        [ASKED_BY.wait],
        [DROPS],
        [],
      ],
      -1,
    )
    await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
      const part = await systemPart(tree)
      const session = sessionNamed('unattended-goal')
      const created = await part.create(session, { attendance: 'unattended', initial: null })
      if (!('ok' in created)) throw new Error(JSON.stringify(created))
      expect(await part.accept(session, partInput('goal-start', 'start'))).toHaveProperty('ok')
      await endedRuns(tree, session, 1)
      const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
      const opened = await tree.clients.longRun['open-line']({ ...where, operation: 'op-open' })
      expect(opened).toMatchObject({ outcome: 'succeeded' })
      expect(await part.accept(session, partInput('goal-on', 'go on'))).toHaveProperty('ok')
      const entries = await endedRuns(tree, session, 2)
      const [, question, drop] = toolResults(entries)
      for (const result of [question, drop])
        expect(result).toContain('nobody attends this conversation')
      expect(
        await tree.cards({ sessionRef: session, states: ['pending', 'decided', 'invalidated'] }),
      ).toEqual([])
    })
  },
)
