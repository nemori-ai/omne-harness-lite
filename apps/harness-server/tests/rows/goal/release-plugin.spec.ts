// @module-tag slow
// Goals as one official Plugin of the release: what it brings is what its manifest lists, and the release runs without it.
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { conditionsOf } from '../../../src/entry/command-conditions-point.ts'
import { attendanceOf, listedWorkOf } from '../../../src/entry/listed-work.ts'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { OFFICIAL_PLUGINS } from '../../../src/official-plugins.ts'
import { goal } from '../../../src/official-plugins/goal.ts'
import { officialRow } from '../../../src/official-rows.ts'
import { defineRow } from '../../../src/row.ts'
import type { SystemPurpose } from '../../../src/rows/authorization/cells.ts'
import { rowGrantInstalled } from '../../../src/rows/authorization/row-grants.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { bodyOf, savedTenant } from '../../r9/support.ts'
import { answeringDecisions } from '../../support/decisions-script.ts'
import { heldForAll, listedBy } from '../../support/official-plugins.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  onReleaseTreeRuns,
  pollUntil,
  toolCalls,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { testAgents } from '../../support/test-agents.ts'
import { treeOf } from '../media-intake/support.ts'
import { everyMinute, PUBLICATION } from '../schedule-session/agent-work.ts'
import { DRAFT } from './journey.ts'

const GATE = 'testGate'
const silent = () => toolCallsByRequest(() => [])
const ASK_BRIEF = 'read the goal'
const BRIEF = { tool: 'Goal', arguments: JSON.stringify({ command: 'brief' }) }

/** Reads the goal once whenever it is asked to, and keeps every request. */
function reading() {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    const since = asked.said.slice(asked.said.findLastIndex(each => each.from === 'person'))
    const wanted =
      since[0]?.text.includes(ASK_BRIEF) && since.every(each => each.calls.length === 0)
    return wanted ? [{ id: `call-brief-${String(requests.length)}`, ...BRIEF }] : []
  })
  return { requests, script }
}

/** Sends one message, waits for its run to end, and gives what the calls of that run were answered. */
async function turn(tree: ReleaseTree, session: string, text: string): Promise<readonly string[]> {
  const of = async (kind: string) =>
    (await historyOf(tree, session)).filter(entry => entry.kind === kind)
  const runs = (await of('run.terminal')).length
  const answered = (await of('message.tool')).length
  const at = ['--session', session, '--tenant', savedTenant(tree.home)]
  const sent = await tree.cli(['send-input', ...at, '--text', text])
  expect(sent.status, sent.stderr + sent.stdout).toBe(0)
  const ended = await pollUntil(
    'the run to end',
    () => of('run.terminal'),
    found => found.length > runs,
  )
  expect(JSON.stringify(ended.at(-1)?.payload)).toContain('completed')
  return (await of('message.tool')).slice(answered).map(entry => JSON.stringify(entry.payload))
}

const goalIn = (tree: ReleaseTree, session: string) => {
  const where = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
  const { goal } = tree.clients
  return {
    read: () => goal['read-goal'](where as never),
    set: () =>
      goal['write-goal']({
        ...where,
        operation: 'op-set-1',
        proposal: { kind: 'set', draft: treeOf(DRAFT) },
        words: null,
      } as never),
    resume: () =>
      goal['command-goal']({ ...where, generation: 1, command: { kind: 'resume' } } as never),
  }
}
/** Goals, but only while a service of this test is here: `gate` takes it away and gives it back. */
function gatedGoals() {
  const open = {
    name: 'test-gate',
    apply(ctx: Context) {
      ctx.provide(GATE, true)
    },
  }
  let up: Fiber | undefined
  let at: Context | undefined
  const definition = defineRow({
    row: 'test-gate',
    implementation: 'contract-double',
    manifest: { provides: [GATE], injects: [], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: 'test-gate-row',
      apply(ctx: Context) {
        at = ctx
        up = ctx.plugin(open)
      },
    },
  })
  const { plugin, needs, ...rest } = goal
  const inject = [...needs, GATE]
  return {
    addedRows: [{ id: 'test-gate', plugin: 'test-gate', config: {}, definition }],
    plugins: () => ({
      goal: officialRow(
        { ...rest, needs: inject, plugin: { ...plugin, inject } },
        OFFICIAL_PLUGINS['goal'],
      ),
    }),
    close: () => up?.dispose(),
    open: () => at?.plugin(open).await(),
  }
}

/** The slash commands of a session, and the agents a tenant can name. */
const commandsIn = async (tree: ReleaseTree, session: string) => {
  const at = { tenant: tenantOf(savedTenant(tree.home)), session: sessionRef(session) }
  const read = await tree.clients.slashCommand['read-catalog'](at)
  if (read.outcome !== 'succeeded') throw new Error(read.outcome)
  return read.body.entries.map(({ full }) => full)
}
const agentsIn = async (tree: ReleaseTree) => {
  const listed = await tree.cli(['asset', 'list', 'AgentDefinition', '--json'])
  expect(listed.status, listed.stderr + listed.stdout).toBe(0)
  return listed.stdout
}

const statusOf = async (tree: ReleaseTree, session: string) => {
  const answer = await goalIn(tree, session).read()
  return answer.outcome === 'succeeded' ? answer.body.goal?.state.status : answer.outcome
}

describe('goals as an official Plugin', () => {
  it(
    'what the registry holds with it and not without it is what its manifest lists, and one binding of each tool it puts (C5)',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      let without: readonly string[] = []
      await onReleaseTree({ script: silent(), withoutRows: () => ['goal'] }, async tree => {
        without = heldForAll(tree)
      })
      const exit = await onReleaseTree({ script: silent() }, async tree => {
        const own = heldForAll(tree)
        const members = await listedBy(tree, 'goal')
        const more = own.filter(each => !without.includes(each))
        const bindings = more.filter(each => each.startsWith('tool.bindings/'))
        expect(more.filter(each => !bindings.includes(each)).toSorted()).toEqual(
          [
            ...members.map(({ point, key, id = '' }) => `${point}/${key}/${id}`),
            'plugin.plugins/goal/',
          ].toSorted(),
        )
        const tools = members.filter(({ point }) => point === 'tool.tools').map(({ key }) => key)
        expect(bindings).toHaveLength(tools.length)
        for (const tool of tools)
          expect(bindings.filter(each => each.includes(tool))).toHaveLength(1)
        expect(without.filter(each => !own.includes(each))).toEqual([])
      })
      expect(exit).toBe(0)
    },
  )

  it(
    'taken out, sessions with a goal, with none, and with the tool at hand or not go on, and the goal is there again when it is put back (C1, C2, C6)',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { requests, script } = reading()
      let holds = false
      const judged = answeringDecisions(script, () => ({ criterion: holds ? 'holds' : 'fails' }))
      const withoutRows = (run: number) => (run === 1 ? ['goal'] : [])
      let aimed = ''
      let plain = ''
      let toolless = ''
      const toolsOf = (from: number) =>
        requests.slice(from).map(asked => asked.tools.map(tool => tool.name))
      const exits = await onReleaseTreeRuns(
        {
          script: judged,
          withoutRows,
          permission: 'bypass-permissions',
          addedRows: [testAgents({ toolless: {} })],
        },
        [
          async tree => {
            plain = await settledSession(tree, 'hello')
            expect((await turn(tree, plain, ASK_BRIEF)).join()).not.toBe('')
            const made = await tree.cli(['create-session', '--definition', 'toolless'])
            expect(made.status, made.stderr + made.stdout).toBe(0)
            toolless = String(bodyOf(made)['session'])
            const before = requests.length
            await turn(tree, toolless, 'hi')
            expect(toolsOf(before)[0]).not.toContain('Goal')
            expect(await agentsIn(tree)).toContain('examiner')
            expect(await commandsIn(tree, plain)).toContain('goal:goal')
            aimed = await settledSession(tree, 'hello again')
            expect(await goalIn(tree, aimed).set()).toMatchObject({ outcome: 'succeeded' })
            await pollUntil(
              'the goal to pause',
              () => statusOf(tree, aimed),
              at => at === 'paused',
            )
          },
          async tree => {
            const taken = () => toolCalls(tree.storageRoot).filter(({ tool }) => tool === 'Goal')
            const before = taken().length
            for (const session of [plain, aimed]) {
              const from = requests.length
              const [answer = ''] = await turn(tree, session, ASK_BRIEF)
              expect(toolsOf(from)[0]).toContain('Goal')
              expect(answer).toMatch(/not (?:here|available)|unavailable/u)
            }
            // What stands in for the tool only answers: the ledger of tools takes no call of it.
            expect(taken()).toHaveLength(before)
            await turn(tree, toolless, 'hi again')
            expect(await commandsIn(tree, plain)).not.toContain('goal:goal')
            const from = requests.length
            const fresh = await tree.cli(['create-session', '--definition', 'general-purpose'])
            expect(fresh.status, fresh.stderr + fresh.stdout).toBe(0)
            await turn(tree, String(bodyOf(fresh)['session']), 'hi')
            expect(toolsOf(from)[0]).not.toContain('Goal')
            const agents = await agentsIn(tree)
            expect(agents).toContain('general-purpose')
            expect(agents).not.toContain('examiner')
            expect(await statusOf(tree, aimed)).toBe('unavailable')
          },
          async tree => {
            expect(await statusOf(tree, aimed)).toBe('paused')
            holds = true
            expect(await goalIn(tree, aimed).resume()).toMatchObject({ outcome: 'succeeded' })
            await pollUntil(
              'the goal to settle',
              () => statusOf(tree, aimed),
              at => at === 'settled',
            )
            const answer = await goalIn(tree, aimed).read()
            expect(answer).toMatchObject({
              body: { goal: { state: { outcome: { kind: 'achieved' } } } },
            })
          },
        ],
      )
      expect(exits).toEqual([0, 0, 0])
    },
  )

  it(
    'listed and not up, a round of an attended session has no basis and waits, its conditions and the aims of work are not known, and it goes on once goals are back (C12)',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script } = reading()
      const gate = gatedGoals()
      const held = Promise.withResolvers<void>()
      const judged = answeringDecisions(script, async () => {
        await held.promise
        return { criterion: 'fails' }
      })
      const { addedRows, plugins } = gate
      const exit = await onReleaseTree(
        {
          script: judged,
          addedRows: [...addedRows, PUBLICATION],
          plugins,
          permission: 'bypass-permissions',
        },
        async tree => {
          const session = await settledSession(tree, 'hello')
          expect(await goalIn(tree, session).set()).toMatchObject({ outcome: 'succeeded' })
          expect(await statusOf(tree, session)).toBe('active')
          const closing = gate.close()
          held.resolve()
          await closing
          const left = heldForAll(tree).filter(each => /goal/iu.test(each))
          expect(left.filter(each => !each.startsWith('tool.bindings/'))).toEqual([])

          const ended = async () =>
            (await historyOf(tree, session)).filter(entry => entry.kind === 'run.terminal').length
          const runs = await ended()
          const at = ['--session', session, '--tenant', savedTenant(tree.home)]
          const sent = await tree.cli(['send-input', ...at, '--text', 'hi'])
          expect(sent.status, sent.stderr + sent.stdout).toBe(0)
          const read = await attendanceOf(
            listedWorkOf(tree.scope),
            { tenant: tree.registrar().tenant, session: session as never },
            'attended',
          )
          expect(read).toMatchObject({ failure: expect.any(String) })
          const { tenant } = tree.registrar()
          expect(conditionsOf(tree.scope)(tenant, 'examining')).toMatchObject({
            kind: 'unavailable',
          })
          const file = join(dirname(tree.home), 'every-minute.json')
          writeFileSync(file, JSON.stringify(everyMinute()))
          const made = await tree.cli(['schedule', 'create', '--definition-file', file])
          expect(made.result, made.stdout).toMatchObject({ outcome: 'basis-unavailable' })
          await new Promise(resolve => setTimeout(resolve, 1_500))
          expect(await ended()).toBe(runs)

          await gate.open()
          await pollUntil('the run to end', ended, count => count > runs)
        },
      )
      expect(exit).toBe(0)
    },
  )

  it(
    'a purpose it asks for and the deployment did not write keeps the release from starting, and without goals there is no grant (C10)',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const listed = OFFICIAL_PLUGINS['goal']!
      const granted = (purposes: readonly SystemPurpose[]) => ({
        ...listed,
        grants: { goal: purposes },
      })
      const short = () => ({ goal: officialRow(goal, granted(['session-create'])) })
      await expect(
        onReleaseTree({ script: silent(), plugins: short }, async () => undefined),
      ).rejects.toThrow(/not granted session-input for goal/u)

      const mayAct = async (tree: ReleaseTree) => rowGrantInstalled(tree.scope, 'goal')
      const seen: boolean[] = []
      await onReleaseTreeRuns(
        { script: silent(), withoutRows: run => (run === 1 ? ['goal'] : []) },
        [
          async tree => void seen.push(await mayAct(tree)),
          async tree => void seen.push(await mayAct(tree)),
        ],
      )
      expect(seen).toEqual([true, false])
    },
  )
})
