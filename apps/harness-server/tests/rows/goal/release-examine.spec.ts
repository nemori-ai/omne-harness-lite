// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { userMessageId } from '@omne-harness/session-protocol'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
  type ScriptedToolCall,
} from '../../support/release-tree.ts'
import { cliOk } from '../../support/planned-model.ts'
import { saidIn as blockIn } from '../../support/reminder-blocks.ts'
import { drbOfWorkspaces, registeredProject, selectionOf } from '../../support/workspaces.ts'
import { treeOf } from '../media-intake/support.ts'
import { goalsOf, reminders } from './journey.ts'
import { testAgents } from '../../support/test-agents.ts'

const workspaceOf = (tree: ReleaseTree) => join(dirname(tree.storageRoot), 'workspace')
const write = (id: string, path: string, text: string) => ({
  id,
  tool: 'Files',
  arguments: JSON.stringify({
    command: 'write',
    intent: 'write',
    params: { path, mode: 'create', text },
  }),
})
const HOLLOW = write('call-hollow', 'snake.js', 'exports.turn = (from, to) => from\n')
const RIGHT = {
  id: 'call-right',
  tool: 'Files',
  arguments: JSON.stringify({
    command: 'edit',
    intent: 'turn right',
    params: { path: 'snake.js', old_text: '=> from', new_text: '=> to' },
  }),
}
const FIRST_RIGHT = write('call-first-right', 'snake.js', 'exports.turn = (from, to) => to\n')
const README = write('call-readme', 'README.md', '# 贪吃蛇\n')
const PLAY = `grep -q '=> to' snake.js`
const METHOD = '用 node 载入 snake.js，喂方向键，看蛇头转不转'
const SNAKE = {
  purpose: '做一个能玩的贪吃蛇',
  criteria: [{ statement: '方向键能控制蛇', evidence: { kind: 'examination', method: METHOD } }],
}
const BATCH = /Batch: (examine\/\d+\/\d+\/[A-Za-z0-9_:-]*)/gu
const NOT_TURNING = '按右键蛇不转向'

type Reading = Readonly<{ value: 'holds' | 'fails' | 'cannot-tell'; refs?: string[]; note: string }>
/** What a scripted examiner does with one batch: run the play command, then hand in this reading citing that run; `refs` cites something else instead. */
function examinerCalls(asked: Asked, batch: string, reading: Reading): ScriptedToolCall[] {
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
function lingering(asked: Asked, calls: readonly ScriptedToolCall[]): readonly ScriptedToolCall[] {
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
function scripted(parts: Parts) {
  const seen = { worker: [] as Asked[], examiner: [] as Asked[] }
  const script = toolCallsByRequest(asked => {
    const batch = [...asked.transcript.matchAll(BATCH)].at(-1)?.[1]
    ;(batch === undefined ? seen.worker : seen.examiner).push(asked)
    return batch === undefined ? parts.worker(asked) : parts.examiner(asked, batch)
  })
  return { script, seen }
}

async function setGoal(tree: ReleaseTree, session: string, draft: object = SNAKE) {
  const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
  const proposal = { kind: 'set', draft: treeOf(draft) }
  const input = { ...where, operation: 'op-set-1', proposal, words: null }
  const set = await tree.clients.goal['write-goal'](input as never)
  expect(set).toMatchObject({ outcome: 'succeeded' })
}
async function recordOf(tree: ReleaseTree, session: string) {
  const { goals, agent } = await goalsOf(tree, session)
  const read = await goals.read(agent, session)
  if (read.kind !== 'done' || read.value === null) throw new Error(JSON.stringify(read))
  return read.value
}
const settled = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'the goal to settle',
    () => recordOf(tree, session),
    record => record.state.status === 'settled',
  )
const OPTIONS = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder', 'run.terminal'],
}
const commandsOfGoal = (asked: Asked): string[] => {
  const { properties } = asked.tool('Goal')!.parameters as {
    properties: { command: { enum: readonly string[] } }
  }
  return properties.command.enum.toSorted()
}
const briefsIn = async (tree: ReleaseTree, examiner: string) =>
  reminders(await historyOf(tree, examiner)).filter(text => text.startsWith('Batch: examine/'))

describe('a criterion examined by a session of its own, on the release tree', () => {
  it(
    'the examiner is handed the brief the system wrote and nothing the working agent said, plays, and hands in what it saw: with everything right the goal is achieved at once and nobody is sent on; its Goal declares every command, and each session is told the ones it cannot use',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script, seen } = scripted({
        worker: asked =>
          asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set') ? [] : [FIRST_RIGHT],
        examiner: (asked, batch) =>
          lingering(asked, examinerCalls(asked, batch, { value: 'holds', note: '蛇头转向了' })),
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session)
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' }, rounds: 0 })
        expect(done.examination).toMatchObject({ batch: null, used: 1 })
        expect(done.readings.criteria.A1).toMatchObject({
          value: 'holds',
          source: 'examiner',
          note: '蛇头转向了',
        })
        const examiner = done.examination.examiner!
        expect(examiner).not.toBe(session)
        const batch = `examine/1/1/s1:${FIRST_RIGHT.id}`
        expect(await briefsIn(tree, examiner)).toEqual([
          [
            `Batch: ${batch}`,
            'Examine each of these criteria yourself and hand in one reading for each with Goal submit, naming this batch.',
            `- [A1] 方向键能控制蛇\n  - 证据: 查验\n  - 查法: ${METHOD}`,
            `Where the work is: ${workspaceOf(tree)}`,
            'Written since the last batch: snake.js',
          ].join('\n\n'),
        ])
        const every = ['brief', 'help', 'propose', 'show', 'submit', 'track']
        expect(commandsOfGoal(seen.examiner[0]!)).toEqual(every)
        // Its first step may fall before the goal names it; from its second request on it is told.
        expect(blockIn(seen.examiner[1], 'goal.examining')).toEqual({
          examining: true,
          closed: ['show', 'propose', 'track'].map(command => ({
            tool: 'Goal',
            command,
            reason:
              'this session examines for a goal: it reads the brief and hands in its readings',
          })),
        })
        const first = seen.examiner[0]!
        expect(first.tools.map(tool => tool.name).toSorted()).toEqual(['Files', 'Goal', 'Shell'])
        expect(first.transcript).toContain('You examine work that another agent did')
        expect(first.carries("You are OMNE's")).toBe(false)
        // The goal settled on what it handed in: a request of the examiner after that is told so, and its declarations stand as they were.
        await pollUntil(
          'the examiner to end its round',
          () => historyOf(tree, examiner),
          seen => seen.some(entry => entry.kind === 'run.terminal'),
        )
        expect(blockIn(seen.examiner.at(-1), 'goal.examining')).toEqual({
          examining: false,
          closed: ['brief', 'submit'].map(command => ({
            tool: 'Goal',
            command,
            reason: 'this session does not examine for a goal',
          })),
        })
        expect(seen.examiner.at(-1)?.tools).toEqual(first.tools)
        expect(commandsOfGoal(seen.worker.at(-1)!)).toEqual(every)
        const driven = 'an active goal drives without asking the person'
        expect(blockIn(seen.worker.at(-1), 'goal.examining')).toEqual({
          examining: false,
          closed: [
            ...['ask', 'form'].map(command => ({ tool: 'Ask', command, reason: driven })),
            ...['Browser', 'Computer'].map(tool => ({ tool, command: 'handoff', reason: driven })),
            ...['brief', 'submit'].map(command => ({
              tool: 'Goal',
              command,
              reason: 'this session does not examine for a goal',
            })),
          ],
        })
        const told = reminders(await historyOf(tree, session))
        expect(told.filter(text => text.includes('You were about to stop'))).toEqual([])
        const read = await recordOf(tree, session)
        expect(read.version).toBe(done.version)
      })
    },
  )

  it(
    'the examiner works where the session of the goal works: with a DRB selected it stands at the same DRB and is told the same roots',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script, seen } = scripted({
        worker: asked =>
          asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set') ? [] : [FIRST_RIGHT],
        examiner: (asked, batch) => examinerCalls(asked, batch, { value: 'holds', note: '转了' }),
      })
      const base = realpathSync(mkdtempSync(join(tmpdir(), 'examined-place-')))
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const shop = await registeredProject(tree, base, 'shop')
        const docs = await registeredProject(tree, base, 'docs')
        const drb = await drbOfWorkspaces(tree, [shop, docs])
        const session = await settledSession(tree, 'hello')
        await cliOk(tree, ['select-resource', '--session', session, '--drb', drb])
        await setGoal(tree, session)
        const done = await settled(tree, session)
        const examiner = done.examination.examiner!
        expect((await selectionOf(tree, examiner))['resource']).toEqual({ kind: 'drb', drb })
        const { selections, ...stands } = blockIn(
          seen.worker.at(-1),
          'session.working-directory',
        ) as Record<string, unknown>
        expect(selections, 'the session of the goal was moved there').toBe('1')
        expect(blockIn(seen.examiner[0], 'session.working-directory')).toEqual(stands)
      })
    },
  )

  it(
    'an examiner that finds the work wrong sends the agent on with what it saw; the fixed work is examined again in the same session and the goal is achieved',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script } = scripted({
        worker: asked => {
          if (asked.mentions(RIGHT.id)) return []
          if (asked.mentions(NOT_TURNING)) return [RIGHT]
          if (asked.mentions(HOLLOW.id)) return []
          return asked.mentions('A goal was set') ? [HOLLOW] : []
        },
        examiner: (asked, batch) =>
          examinerCalls(
            asked,
            batch,
            batch.endsWith(RIGHT.id)
              ? { value: 'holds', note: '蛇头转向了' }
              : { value: 'fails', note: NOT_TURNING },
          ),
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session)
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' }, rounds: 1 })
        expect(done.examination.used).toBe(2)
        const sentOn = reminders(await historyOf(tree, session)).filter(text =>
          text.includes(NOT_TURNING),
        )
        expect(sentOn).toHaveLength(1)
        const briefs = await briefsIn(tree, done.examination.examiner!)
        expect(briefs.map(text => text.split('\n')[0])).toEqual([
          `Batch: examine/1/1/s1:${HOLLOW.id}`,
          `Batch: examine/1/1/s1:${RIGHT.id}`,
        ])
      })
    },
  )

  it(
    'readings that cite a call which is not of this examination are handed back with the ids that can be cited; handed in again with one of those they are taken, and the goal is achieved on one examination',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const submit = (id: string, batch: string, refs: string[]) => ({
        id,
        tool: 'Goal',
        arguments: JSON.stringify({
          command: 'submit',
          params: {
            batch,
            readings: [{ criterion: 'A1', value: 'holds', refs, note: '蛇头转向了' }],
          },
        }),
      })
      const { script, seen } = scripted({
        worker: asked =>
          asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set') ? [] : [FIRST_RIGHT],
        examiner: (asked, batch) => {
          const [play] = examinerCalls(asked, batch, { value: 'holds', note: '' })
          if (play?.tool === 'Shell') return [play]
          if (!asked.mentions('x-loose')) return [submit('x-loose', batch, [FIRST_RIGHT.id])]
          return asked.mentions('x-again')
            ? []
            : [submit('x-again', batch, [`x-play-${batch.replace(/[^A-Za-z0-9]/gu, '-')}`])]
        },
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session)
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' } })
        expect(done.examination.used).toBe(1)
        const play = `x-play-examine-1-1-s1-${FIRST_RIGHT.id}`
        expect(done.readings.criteria.A1).toMatchObject({ value: 'holds', source: 'examiner' })
        expect(done.examination.read.A1?.refs).toEqual([`s1:${play}`])
        const told = seen.examiner.find(
          asked => asked.mentions('x-loose') && asked.mentions('refs'),
        )?.transcript
        expect(told).toContain(`no tool call of this examination: ${FIRST_RIGHT.id}`)
        expect(told).toContain(`Those you can cite: s1:${play} Shell`)
      })
    },
  )

  it(
    'an examiner that ends its round without handing anything in leaves the criterion untold: the agent is sent on, and the next batch is examined',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script } = scripted({
        worker: asked => {
          if (asked.mentions(README.id)) return []
          if (asked.mentions('ended without handing in its readings')) return [README]
          return asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set')
            ? []
            : [FIRST_RIGHT]
        },
        examiner: (asked, batch) =>
          batch.endsWith(README.id)
            ? examinerCalls(asked, batch, { value: 'holds', note: '蛇头转向了' })
            : [],
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session)
        const first = await pollUntil(
          'the round that handed nothing in to be read as over',
          () => recordOf(tree, session),
          record => record.examination.read.A1 !== undefined,
        )
        expect(first.examination.read.A1).toMatchObject({
          value: 'cannot-tell',
          note: 'the examination ended without handing in its readings',
        })
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' } })
        expect(done.examination.used).toBe(2)
      })
    },
  )

  it(
    'a batch that is out while the agent writes again is replaced by the next one: the examiner is stopped on the old batch, and what counts is the reading of the new one',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const gate = join(realpathSync(mkdtempSync(join(tmpdir(), 'examine-gate-'))), 'go')
      const WAIT = 'x-wait-for-the-gate'
      const waiting = {
        id: WAIT,
        tool: 'Shell',
        arguments: JSON.stringify({
          command: 'execute',
          intent: 'play a long game',
          params: {
            script: `n=0; while [ ! -f '${gate}' ] && [ $n -lt 300 ]; do sleep 0.2; n=$((n+1)); done`,
          },
        }),
      }
      const { script } = scripted({
        worker: asked => {
          if (asked.mentions(README.id)) return []
          if (asked.mentions('再加一份说明')) return [README]
          return asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set')
            ? []
            : [FIRST_RIGHT]
        },
        examiner: (asked, batch) => {
          if (batch.endsWith(README.id))
            return examinerCalls(asked, batch, { value: 'holds', note: '带着说明再走了一局' })
          return asked.mentions(WAIT)
            ? examinerCalls(asked, batch, { value: 'holds', note: '第一局' })
            : [waiting]
        },
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session)
        const out = await pollUntil(
          'the first batch to be taken',
          () => recordOf(tree, session),
          record => record.examination.batch?.delivery === 'handed',
        )
        const sent = await tree.clients.session['send-input']({
          tenant: tenantOf(savedTenant(tree.home)),
          session: sessionRef(session),
          acceptId: 'accept-more-1',
          inputId: 'in-more-1',
          message: treeOf({
            id: await userMessageId('in-more-1'),
            role: 'user',
            blocks: [
              {
                kind: 'text',
                id: 'b1',
                visibility: { toHuman: true, toModel: true },
                text: '再加一份说明',
              },
            ],
          }),
        } as never)
        expect(sent).toMatchObject({ outcome: 'succeeded' })
        const replaced = await pollUntil(
          'the next batch to be out',
          () => recordOf(tree, session),
          record => record.examination.batch?.key.written === `s1:${README.id}`,
        )
        expect(replaced.examination.used).toBe(2)
        writeFileSync(gate, '')
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' } })
        expect(done.examination.read.A1).toMatchObject({
          key: { written: `s1:${README.id}` },
          note: '带着说明再走了一局',
        })
        expect(done.examination.examiner).toBe(out.examination.examiner)
        const ended = (await historyOf(tree, done.examination.examiner!))
          .filter(entry => entry.kind === 'run.terminal')
          .map(entry => (entry.payload as { terminal: { outcome: string } }).terminal.outcome)
        expect(ended[0]).toBe('cancelled')
      })
    },
  )

  it(
    'the person revises the goal while a batch is out and no round is going: the examiner is stopped on the old batch, the new revision is handed over without the agent stopping again, and what counts is its reading',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const gate = join(realpathSync(mkdtempSync(join(tmpdir(), 'examine-gate-'))), 'go')
      const WAIT = 'x-wait-for-the-gate'
      const script = `n=0; while [ ! -f '${gate}' ] && [ $n -lt 300 ]; do sleep 0.2; n=$((n+1)); done`
      const params = { command: 'execute', intent: 'play a long game', params: { script } }
      const waiting = { id: WAIT, tool: 'Shell', arguments: JSON.stringify(params) }
      const { script: model, seen } = scripted({
        worker: asked =>
          asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set') ? [] : [FIRST_RIGHT],
        examiner: (asked, batch) => {
          if (batch.startsWith('examine/1/2/'))
            return examinerCalls(asked, batch, { value: 'holds', note: '照新的正文走了一局' })
          return asked.mentions(WAIT) ? [] : [waiting]
        },
      })
      await onReleaseTree({ ...OPTIONS, script: model }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session)
        const out = await pollUntil(
          'the first batch to be taken',
          () => recordOf(tree, session),
          record => record.examination.batch?.delivery === 'handed',
        )
        // Handed over is not started: revised before the examiner runs, there is no run to stop.
        await pollUntil(
          'the examiner to be at work on it',
          () => seen.examiner.length,
          requests => requests > 0,
        )
        const workerRequests = seen.worker.length
        const entry = { ...SNAKE.criteria[0], statement: '方向键与 WASD 都能控制蛇' }
        const changes = treeOf([{ op: 'replace', id: 'A1', entry }])
        const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
        const revised = await tree.clients.goal['write-goal']({
          ...where,
          operation: 'op-revise-1',
          proposal: { kind: 'revise', changes },
          words: null,
        } as never)
        expect(revised).toMatchObject({ outcome: 'succeeded' })
        const again = await pollUntil(
          'the batch of the new revision to be out',
          () => recordOf(tree, session),
          record => record.examination.batch?.key.revision === 2,
        )
        expect(again.examination.used).toBe(2)
        writeFileSync(gate, '')
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' }, revision: 2, rounds: 0 })
        expect(done.examination.read.A1).toMatchObject({
          key: { revision: 2 },
          value: 'holds',
          note: '照新的正文走了一局',
        })
        expect(done.examination.examiner).toBe(out.examination.examiner)
        expect(seen.worker).toHaveLength(workerRequests)
        const ended = await pollUntil(
          'the run of the examiner to end',
          async () =>
            (await historyOf(tree, done.examination.examiner!))
              .filter(found => found.kind === 'run.terminal')
              .map(found => (found.payload as { terminal: { outcome: string } }).terminal.outcome),
          outcomes => outcomes.length > 0,
        )
        expect(ended[0]).toBe('cancelled')
      })
    },
  )

  it(
    'once the examinations of the budget are used up no further batch is handed over: the goal ends by its budget, with what the last examination saw',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const budget = {
        statement: '预算用尽',
        kind: 'budget',
        limits: [
          { amount: 20, unit: 'rounds' },
          { amount: 1, unit: 'examinations' },
        ],
        deliver: '做到哪一步、还差什么',
        counts: 'failure',
      }
      const { script, seen } = scripted({
        worker: asked => {
          if (asked.mentions(README.id)) return []
          if (asked.mentions(NOT_TURNING)) return [README]
          return asked.mentions(HOLLOW.id) || !asked.mentions('A goal was set') ? [] : [HOLLOW]
        },
        examiner: (asked, batch) =>
          examinerCalls(asked, batch, { value: 'fails', note: NOT_TURNING }),
      })
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const session = await settledSession(tree, 'hello')
        await setGoal(tree, session, { ...SNAKE, exits: [budget] })
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'exit', exit: 'X1' } })
        expect(done.examination).toMatchObject({ batch: null, used: 1 })
        expect(await briefsIn(tree, done.examination.examiner!)).toHaveLength(1)
        const batches = seen.examiner.map(
          asked => [...asked.transcript.matchAll(BATCH)].at(-1)?.[1],
        )
        expect(new Set(batches)).toEqual(new Set([`examine/1/1/s1:${HOLLOW.id}`]))
      })
    },
  )

  it(
    'is examined all the same in a release without the official agents: who examines comes with the goal, not with them',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script, seen } = scripted({
        worker: asked =>
          asked.mentions(FIRST_RIGHT.id) || !asked.mentions('A goal was set') ? [] : [FIRST_RIGHT],
        examiner: (asked, batch) =>
          examinerCalls(asked, batch, { value: 'holds', note: '蛇头转向了' }),
      })
      const worker = {
        inherit: { from: 'official', categories: ['tool'], resident: true },
        defaultModel: { name: 'anthropic/claude-sonnet-5.6' },
      }
      const without = {
        withoutRows: ['general-purpose', 'coding', 'deep-research'],
        addedRows: [testAgents({ worker })],
      }
      await onReleaseTree({ ...OPTIONS, ...without, script }, async tree => {
        const session = await settledSession(tree, 'hello', 'worker')
        await setGoal(tree, session)
        const done = await settled(tree, session)
        expect(done.state).toMatchObject({ outcome: { kind: 'achieved' } })
        expect(done.readings.criteria.A1).toMatchObject({ value: 'holds', source: 'examiner' })
        expect(seen.examiner[0]?.system).toContain('You examine work that another agent did')
      })
    },
  )
})
