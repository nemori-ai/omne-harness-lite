// @module-tag slow
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { readConfirmOption } from '@omne-harness/goal-contract'
import { answeringDecisions, type AskedDecision } from '../../support/decisions-script.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
} from '../../support/release-tree.ts'
import {
  ASKED,
  confirmedToTheEnd,
  count,
  judgingRecords,
  proposed,
  PROPOSE,
  reminders,
  SENT_ON,
  TYPED,
  WRITE,
} from './journey.ts'

const lookAgain = (nth: number) => ({
  id: `call-read-${String(nth)}`,
  tool: 'Files',
  arguments: JSON.stringify({
    command: 'read',
    intent: 'look at the change note again',
    params: { path: 'CHANGELOG.md' },
  }),
})

/** The scripted agent: it proposes the goal when asked for one, writes the change note once the goal stands, reads it again each time it is sent on, then stops. */
function agentScript(requests: Asked[]) {
  return toolCallsByRequest(asked => {
    requests.push(asked)
    if (!asked.mentions(ASKED)) return []
    if (!asked.mentions(PROPOSE.id)) return [PROPOSE]
    if (!asked.mentions(WRITE.id)) return [WRITE]
    const sentOn = asked.transcript.split(SENT_ON).length - 1
    const owed = Array.from({ length: sentOn }, (_, nth) => lookAgain(nth + 1))
    return owed.filter(call => !asked.mentions(call.id)).slice(0, 1)
  })
}

const OPTIONS = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

describe('/goal on the release tree', () => {
  it(
    'the model reads the typed line and the prompt as two blocks, its proposal puts up a card; once the person confirms, the goal stands, the same run is sent on twice while the judge reads it as not met and the agent keeps looking, and ends when it is; a judge model the tenant sets meanwhile is used from the next judging',
    { timeout: 300_000 },
    async () => {
      const requests: Asked[] = []
      const judged: AskedDecision[] = []
      const during = { firstJudging: async () => {} }
      const script = answeringDecisions(
        agentScript(requests),
        async (_ask, nth) => {
          if (nth === 0) await during.firstJudging()
          return { criterion: nth < 2 ? 'fails' : 'holds' }
        },
        judged,
      )
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        during.firstJudging = async () => {
          const set = ['setting', 'set', '--independent', 'goal/judge', 'model']
          const changed = await tree.cli([...set, '--value', '"typesafe/jev-1.14"'])
          expect(changed.status, changed.stderr).toBe(0)
        }
        const { session, card, agent, goals } = await proposed(tree)
        expect(card.question.title).toBe('确认这个目标')
        expect(card.question.description).toContain('## 目的\n把改动说明写进 CHANGELOG')
        expect(card.question.description).toContain('- [A1] 改动说明写进了 CHANGELOG')
        expect(card.question.options.map(option => option.label)).toEqual(['不设了', '确认'])
        expect(readConfirmOption(card.question.options[1]!.id)?.base).toEqual({
          generation: 0,
          revision: 0,
          live: false,
        })
        expect(await goals.read(agent, session)).toMatchObject({ kind: 'done', value: null })
        const waiting = await historyOf(tree, session)
        expect(count(waiting, 'run.started') - count(waiting, 'run.terminal')).toBe(1)

        const entries = await confirmedToTheEnd(tree, session, card)
        expect(await goals.read(agent, session)).toMatchObject({
          kind: 'done',
          value: {
            state: {
              status: 'settled',
              outcome: { kind: 'achieved' },
              rounds: 2,
              revision: 1,
              attendance: 'attended',
            },
            body: { purpose: '把改动说明写进 CHANGELOG' },
            history: [{ via: 'card', draftedBy: 'agent', revision: 1, words: TYPED }],
            readings: { criteria: { A1: { value: 'holds', source: 'judge' } } },
            wake: null,
          },
        })

        const asking = requests.find(asked => asked.mentions(ASKED))?.transcript ?? ''
        expect(asking).toContain(TYPED)
        expect(asking).toContain('goal:goal (layer official, version 1), named by the person.')
        expect(asking.indexOf(TYPED)).toBeLessThan(asking.indexOf('named by the person'))
        const person = entries.filter(entry => entry.kind === 'message.user').at(-1)
        if (person === undefined) throw new Error('the typed line is not in the history')
        type Blocks = { text: string; origin?: object }[]
        const { blocks } = (person.payload as { message: { blocks: Blocks } }).message
        expect(blocks).toHaveLength(2)
        expect(blocks[0]).toMatchObject({ text: TYPED })
        expect(blocks[0]?.origin).toBeUndefined()
        expect(blocks[1]?.origin).toMatchObject({ name: 'goal:goal', layer: 'official' })

        expect(requests).toHaveLength(8)
        expect(requests[2]?.transcript).toContain(
          'The person confirmed. The goal stands as revision 1.',
        )
        const sentOn = reminders(entries).filter(text => text.includes(SENT_ON))
        expect(sentOn).toHaveLength(2)
        expect(sentOn[0]).toContain(
          'Still open:\n- [A1] 改动说明写进了 CHANGELOG：证据显示没做到（判定）',
        )
        expect(reminders(waiting).filter(text => text.includes(SENT_ON))).toEqual([])
        expect(requests[3]?.mentions(SENT_ON)).toBe(false)
        expect(requests.slice(4).map(asked => asked.transcript.split(SENT_ON).length - 1)).toEqual([
          1, 1, 2, 2,
        ])

        expect(judged.map(ask => ask.model)).toEqual([
          'openai/gpt-6-luna-decisions',
          'typesafe/jev-1.14',
          'typesafe/jev-1.14',
        ])
        expect(judged.map(ask => Object.keys(ask.questions))).toEqual(Array(3).fill(['A1', 'N1']))
        expect(JSON.stringify(judged[0]?.state)).toContain('- 首页提速')
        const records = await judgingRecords(tree)
        expect(records.map(record => record.consumer.position)).toEqual([
          '1.1/0/0/0',
          '1.3/0/0/0',
          '1.5/0/0/0',
        ])
        expect(records.map(record => record.labels.model)).toEqual(judged.map(ask => ask.model))
        for (const record of records)
          expect(record).toMatchObject({
            outcome: 'completed',
            accounted: true,
            usage: [
              { name: 'input', state: 'known', lexeme: '120' },
              { name: 'output', state: 'known', lexeme: '8' },
            ],
            cost: { state: 'known', lexeme: '0.0004' },
            connectRetries: 0,
          })
      })
    },
  )

  it(
    'a judge that fails is not sent the same call again: it is asked anew twice at most, the goal goes on after a while, and once that happened too often it pauses and the person is told in the conversation',
    { timeout: 300_000 },
    async () => {
      const requests: Asked[] = []
      const judged: AskedDecision[] = []
      const script = answeringDecisions(agentScript(requests), () => ({ refused: 500 }), judged)
      const policy = { reconcileIntervalMs: 1_000, limits: { againAfterMs: [3_000] } }
      await onReleaseTree({ ...OPTIONS, script, rowConfig: { goal: { policy } } }, async tree => {
        const { session, card, agent, goals } = await proposed(tree)
        await confirmedToTheEnd(tree, session, card)
        const read = () => goals.read(agent, session)
        const state = await pollUntil('the goal to pause', read, found =>
          JSON.stringify(found).includes('"status":"paused"'),
        )
        const entries = await pollUntil(
          'the round that went on to end',
          () => historyOf(tree, session),
          written => count(written, 'run.terminal') === 3,
        )
        expect(state).toMatchObject({
          kind: 'done',
          value: {
            state: { status: 'paused', rounds: 0, pause: { by: 'verdict', row: 8, exit: null } },
            readings: { criteria: {} },
            wake: null,
          },
        })
        const records = await judgingRecords(tree)
        expect(records.map(record => record.outcome)).toEqual(Array(6).fill('failed'))
        const positions = records.map(record => record.consumer.position)
        expect(positions.slice(0, 3)).toEqual(['1.1/0/0/0', '1.1/0/0/1', '1.1/0/0/2'])
        // The judging after the wait is another one: no call of the first is taken for it.
        expect(new Set(positions).size).toBe(6)
        expect(judged).toHaveLength(6)
        const told = reminders(entries).filter(text => text.includes('目标暂停了，交给你定。'))
        expect(told).toHaveLength(1)
        expect(told[0]).toContain('隔着时间问了几次，判定都答不出，没法核对做没做到。')
        expect(told[0]).toContain('- [A1] 改动说明写进了 CHANGELOG：没读过')
        expect(told[0]).toContain('你可以恢复、修订或取消这个目标。')
        expect(reminders(entries).filter(text => text.includes(SENT_ON))).toEqual([])
        expect(requests).toHaveLength(5)
        expect(requests.some(asked => asked.carries('目标暂停了'))).toBe(false)
        for (const kind of ['pause', 'resume', 'cancel'] as const)
          expect(await goals.command(agent, { session, command: { kind } })).toEqual({
            kind: 'refused',
            reason: { kind: 'denied' },
          })
      })
    },
  )
})
