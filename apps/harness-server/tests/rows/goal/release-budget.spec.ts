// @module-tag slow
import { describe, expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, type ReleaseTree } from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'
import {
  briefsIn,
  examinerCalls,
  FIRST_RIGHT,
  HOLLOW,
  NOT_TURNING,
  OPTIONS,
  recordOf,
  RIGHT,
  scripted,
  setGoal,
  settled,
  SNAKE,
  type Reading,
} from './examining.ts'

const budget = (examinations: number) => ({
  statement: '预算用尽',
  kind: 'budget',
  limits: [
    { amount: 20, unit: 'rounds' },
    { amount: examinations, unit: 'examinations' },
  ],
  deliver: '当前的结果',
  counts: 'failure',
})
const clientsOf = (tree: ReleaseTree, session: string) => {
  const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
  const { goal } = tree.clients
  return {
    async state() {
      const read = await goal['read-goal'](where as never)
      if (read.outcome !== 'succeeded' || read.body.goal === null) throw new Error(read.outcome)
      return read.body.goal.state
    },
    revise: (changes: unknown, goesOn?: boolean) =>
      goal['write-goal']({
        ...where,
        operation: 'op-revise-1',
        proposal: { kind: 'revise', changes: treeOf(changes), ...(goesOn && { goesOn }) },
        words: null,
      } as never),
    command: (command: unknown) =>
      goal['command-goal']({ ...where, generation: 1, command } as never),
  }
}
const stopped = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'the goal to stop for its person',
    () => recordOf(tree, session),
    record => record.state.status === 'paused',
  )

/** The worker writes a game that does not turn, and mends it once it is told so. */
const mending = (asked: Asked) => {
  if (asked.mentions(RIGHT.id)) return []
  if (asked.mentions(NOT_TURNING)) return [RIGHT]
  if (asked.mentions(HOLLOW.id)) return []
  return asked.mentions('A goal was set') ? [HOLLOW] : []
}
const judged = (batch: string): Reading =>
  batch.endsWith(RIGHT.id)
    ? { value: 'holds', note: '蛇头转向了' }
    : { value: 'fails', note: NOT_TURNING }

describe('a goal that used up its budget while its person is there, on the release tree', () => {
  it(
    'stops and says of what; it does not go on until it is given more, and then goes on in the same write and is achieved',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script } = scripted({
        worker: mending,
        examiner: (asked, batch) => examinerCalls(asked, batch, judged(batch)),
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session, { ...SNAKE, exits: [budget(1)] })
        const goal = clientsOf(tree, session)
        await stopped(tree, session)
        expect(await goal.state()).toMatchObject({
          status: 'paused',
          pause: {
            by: 'verdict',
            row: 3,
            exit: 'X1',
            spent: 'examinations',
            says: '预算用完了：定的是查验 1 次，都用了，还有要查的没查。',
          },
        })
        expect(await goal.command({ kind: 'resume' })).toEqual({
          outcome: 'conflict',
          body: { reason: 'not-its-cause', because: 'budget-used-up' },
        })
        const more = await goal.revise([{ op: 'replace', id: 'X1', entry: budget(2) }], true)
        expect(more).toMatchObject({
          outcome: 'succeeded',
          body: { goal: { state: { status: 'active', revision: 2 } } },
        })
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' } })
        expect(done.examination.used).toBe(2)
      })
    },
  )

  it(
    'settles by the exit of the budget when its person would rather',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script } = scripted({
        worker: mending,
        examiner: (asked, batch) => examinerCalls(asked, batch, judged(batch)),
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session, { ...SNAKE, exits: [budget(1)] })
        await stopped(tree, session)
        const settle = await clientsOf(tree, session).command({
          kind: 'settle-by-exit',
          exit: 'X1',
        })
        expect(settle).toMatchObject({
          outcome: 'succeeded',
          body: { goal: { state: { outcome: { kind: 'exit', exit: 'X1', counts: 'failure' } } } },
        })
      })
    },
  )
})

describe('a goal revised after some of it was examined, on the release tree', () => {
  it(
    'has only what the revision touched examined again: what was read of the rest still counts',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const STARTS = { statement: '一打开就能玩', evidence: SNAKE.criteria[0]!.evidence }
      const SOUND = { statement: '吃到食物有声音', evidence: SNAKE.criteria[0]!.evidence }
      const both = { ...SNAKE, criteria: [STARTS, SOUND] }
      const { script } = scripted({
        worker: asked =>
          asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set') ? [] : [FIRST_RIGHT],
        examiner: (asked, batch) => {
          const first = batch.startsWith('examine/1/1/')
          const [call] = examinerCalls(asked, batch, { value: 'holds', note: '开起来了' })
          if (call === undefined || call.tool === 'Shell') return call === undefined ? [] : [call]
          const sent = JSON.parse(call.arguments) as {
            params: { readings: { refs: readonly string[] }[] }
          }
          const { refs } = sent.params.readings[0]!
          const second = first
            ? { criterion: 'A2', value: 'fails', refs, note: '没有声音' }
            : { criterion: 'A2', value: 'holds', refs, note: '画面闪一下' }
          sent.params.readings = first ? [...sent.params.readings, second] : [second]
          return [{ ...call, arguments: JSON.stringify(sent) }]
        },
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session, both)
        const short = await stopped(tree, session)
        expect(short.readings.criteria).toMatchObject({
          A1: { value: 'holds', note: '开起来了' },
          A2: { value: 'fails', note: '没有声音' },
        })
        const entry = { ...SOUND, statement: '吃到食物画面闪一下' }
        const revised = await clientsOf(tree, session).revise(
          [{ op: 'replace', id: 'A2', entry }],
          true,
        )
        expect(revised).toMatchObject({ outcome: 'succeeded' })
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' }, revision: 2 })
        expect(done.examination.read.A1).toMatchObject({ key: { revision: 1 }, note: '开起来了' })
        expect(done.examination.read.A2).toMatchObject({ key: { revision: 2 }, note: '画面闪一下' })
        const briefs = await briefsIn(tree, done.examination.examiner!)
        expect(briefs).toHaveLength(2)
        expect(briefs[0]).toContain('[A1]')
        expect(briefs[1]).toContain('[A2] 吃到食物画面闪一下')
        expect(briefs[1]).not.toContain('[A1]')
      })
    },
  )
})
