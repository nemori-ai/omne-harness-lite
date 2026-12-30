import { dirname, join } from 'node:path'
import { expect } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import { treeOf } from '../media-intake/support.ts'
import { goalsOf, reminders } from './journey.ts'

export const workspaceOf = (tree: ReleaseTree) => join(dirname(tree.storageRoot), 'workspace')
const write = (id: string, path: string, text: string) => ({
  id,
  tool: 'Files',
  arguments: JSON.stringify({
    command: 'write',
    intent: 'write',
    params: { path, mode: 'create', text },
  }),
})
export const HOLLOW = write('call-hollow', 'snake.js', 'exports.turn = (from, to) => from\n')
export const RIGHT = {
  id: 'call-right',
  tool: 'Files',
  arguments: JSON.stringify({
    command: 'edit',
    intent: 'turn right',
    params: { path: 'snake.js', old_text: '=> from', new_text: '=> to' },
  }),
}
export const FIRST_RIGHT = write(
  'call-first-right',
  'snake.js',
  'exports.turn = (from, to) => to\n',
)
export const README = write('call-readme', 'README.md', '# 贪吃蛇\n')
const PLAY = `grep -q '=> to' snake.js`
export const METHOD = '用 node 载入 snake.js，喂方向键，看蛇头转不转'
export const SNAKE = {
  purpose: '做一个能玩的贪吃蛇',
  criteria: [{ statement: '方向键能控制蛇', evidence: { kind: 'examination', method: METHOD } }],
}
export const BATCH = /Batch: (examine\/\d+\/\d+\/[A-Za-z0-9_:-]*)/gu
export const NOT_TURNING = '按右键蛇不转向'

export type Reading = Readonly<{
  value: 'holds' | 'fails' | 'cannot-tell'
  refs?: string[]
  note: string
}>
/** What a scripted examiner does with one batch: run the play command, then hand in this reading citing that run; `refs` cites something else instead. */
export function examinerCalls(asked: Asked, batch: string, reading: Reading): ScriptedToolCall[] {
  const mark = batch.replace(/[^A-Za-z0-9]/gu, '-')
  const play = `x-play-${mark}`
  const handIn = `x-submit-${mark}`
  if (asked.mentions(handIn)) return []
  if (reading.refs === undefined && !asked.mentions(play))
    return [
      {
        id: play,
        tool: 'Shell',
        arguments: JSON.stringify({
          command: 'execute',
          intent: 'play the game',
          params: { script: PLAY },
        }),
      },
    ]
  const readings = [{ criterion: 'A1', refs: [play], ...reading }]
  const params = { batch, readings }
  return [{ id: handIn, tool: 'Goal', arguments: JSON.stringify({ command: 'submit', params }) }]
}

const WAITS = 12
/** After it handed in, the examiner waits half a second at a time until it is told that it examines no longer, a few times at most. */
export function lingering(
  asked: Asked,
  calls: readonly ScriptedToolCall[],
): readonly ScriptedToolCall[] {
  const waited = asked.transcript.match(/x-wait-\d+/gu)?.length ?? 0
  if (calls.length > 0 || asked.mentions('"examining":false') || waited >= WAITS * 2) return calls
  return [
    {
      id: `x-wait-${waited / 2}`,
      tool: 'Shell',
      arguments: JSON.stringify({
        command: 'execute',
        intent: 'wait for the verdict',
        params: { script: 'sleep 0.5' },
      }),
    },
  ]
}

type Parts = Readonly<{
  worker(asked: Asked): readonly ScriptedToolCall[]
  examiner(asked: Asked, batch: string): readonly ScriptedToolCall[]
}>
/** One scripted gateway for both sessions: a request that carries a brief is the examining session's. */
export function scripted(parts: Parts) {
  const seen = { worker: [] as Asked[], examiner: [] as Asked[] }
  const script = toolCallsByRequest(asked => {
    const batch = [...asked.transcript.matchAll(BATCH)].at(-1)?.[1]
    ;(batch === undefined ? seen.worker : seen.examiner).push(asked)
    return batch === undefined ? parts.worker(asked) : parts.examiner(asked, batch)
  })
  return { script, seen }
}

export async function setGoal(tree: ReleaseTree, session: string, draft: object = SNAKE) {
  const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
  const proposal = { kind: 'set', draft: treeOf(draft) }
  const input = { ...where, operation: 'op-set-1', proposal, words: null }
  const set = await tree.clients.goal['write-goal'](input as never)
  expect(set).toMatchObject({ outcome: 'succeeded' })
}
export async function recordOf(tree: ReleaseTree, session: string) {
  const { goals, agent } = await goalsOf(tree, session)
  const read = await goals.read(agent, session)
  if (read.kind !== 'done' || read.value === null) throw new Error(JSON.stringify(read))
  return read.value
}
export const settled = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'the goal to settle',
    () => recordOf(tree, session),
    record => record.state.status === 'settled',
  )
export const stopped = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'the goal to stop for its person',
    () => recordOf(tree, session),
    record => record.state.status === 'paused',
  )
export const OPTIONS = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder', 'run.terminal'],
}
export const commandsOfGoal = (asked: Asked): string[] => {
  const { properties } = asked.tool('Goal')!.parameters as {
    properties: { command: { enum: readonly string[] } }
  }
  return properties.command.enum.toSorted()
}
export const briefsIn = async (tree: ReleaseTree, examiner: string) =>
  reminders(await historyOf(tree, examiner)).filter(text => text.startsWith('Batch: examine/'))
