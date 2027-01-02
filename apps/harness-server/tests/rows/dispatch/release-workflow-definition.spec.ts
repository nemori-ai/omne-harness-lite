// @module-tag slow
// Starts the release tree: an agent publishes workflow definitions, runs one by its name, uses one as a node of another graph, and stops a workflow that runs another.
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Dispatch } from '@omne-harness/dispatch-contract'
import {
  planner,
  extensions,
  files,
  plan,
  plannedFollowing,
  type PlannedCall,
} from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { outcomesOf, registryAs, settledWhen } from './release-support.ts'

const OPTIONS = {
  script: plannedFollowing,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

const leave = { to: 'end' }
const end = (reply: string) => ({
  kind: 'finish',
  reply,
  exits: { vetoed: { to: 'end', back: 'budget' } },
})
const doc = (name: string, more = '') =>
  `---\nname: ${name}\nsummary: The ${name} workflow of the release test.\n${more}---\nRuns once.\n`
const CITY =
  '{ type: object, properties: { city: { type: string } }, required: [city], additionalProperties: false }'
/** Says back the input it takes. */
const TRIAGE = {
  start: 'take',
  vars: { heard: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { set: { heard: "answer.inputs.map(m, m.text).join('')" }, to: 'end' } },
    },
    end: end("'triaged: ' + heard"),
  },
}
const holdScript = ': > held-inner; while [ ! -f never-inner ]; do sleep 0.1; done'
/** Takes its input, then waits in a Shell call for a file nobody writes: only a stop ends it. */
const HOLDER = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'hold' } } },
    hold: {
      kind: 'tool',
      name: JSON.stringify('Shell'),
      arguments: JSON.stringify({
        command: 'execute',
        intent: 'hold the workflow',
        params: { script: holdScript },
      }),
      exits: { result: leave, failed: leave, blocked: leave },
    },
    end: end("'released'"),
  },
}
/** Runs a Shell step for each of three items and keeps what each one set: a body with a set is as deep as a workflow gets. */
const FANOUT = {
  start: 'take',
  vars: { parts: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'fan' } } },
    fan: {
      kind: 'map',
      over: "['a', 'b', 'c']",
      join: 'settle',
      body: {
        start: 'one',
        vars: { said: '' },
        nodes: {
          one: {
            kind: 'tool',
            name: JSON.stringify('Shell'),
            arguments: JSON.stringify({ command: 'info' }),
            exits: {
              result: { to: 'back', set: { said: "'ok-' + item" } },
              failed: { to: 'back', set: { said: "'failed-' + item" } },
              blocked: { to: 'back', set: { said: "'blocked-' + item" } },
            },
          },
          back: { kind: 'return', value: 'said' },
        },
      },
      exits: { done: { to: 'end', set: { parts: 'answer.results' } } },
    },
    end: end('json(parts)'),
  },
}
const SCORE =
  '{ type: object, properties: { score: { type: integer } }, required: [score], additionalProperties: false }'
/** Ends with a reply of the shape it declares. */
const SCORED = { ...TRIAGE, nodes: { ...TRIAGE.nodes, end: end('json({"score": 7})') } }
/** Runs a published workflow definition as its one step, and keeps what it `found` in the answer. */
const stepping = (name: string, input: string, reply: string, found = 'null') => ({
  start: 'take',
  vars: { found: null },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'step' } } },
    step: {
      kind: 'workflow',
      name: JSON.stringify(name),
      input: JSON.stringify(input),
      exits: {
        result: { to: 'end', set: { found } },
        failed: leave,
        withdrawn: leave,
        blocked: leave,
      },
    },
    end: end(reply),
  },
})
const BROKEN = {
  ...TRIAGE,
  nodes: { ...TRIAGE.nodes, think: { kind: 'model', exits: {} } },
}

const run = (params: Record<string, unknown>): PlannedCall => ({
  tool: 'DynamicWorkflow',
  arguments: { command: 'run', intent: 'run the workflow', params },
})
const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })
const publish = (id: string, name: string) =>
  extensions('publish', {
    id,
    category: 'WorkflowDefinition',
    name,
    dir: `workflows/${name}`,
  })

async function ok(tree: ReleaseTree, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { body: Record<string, unknown> }
}

describe('workflow definitions on the release tree (C309)', () => {
  it(
    'an agent publishes a workflow definition and a broken one is refused with every place; run by its name takes the exact version and holds the input to its shape; another graph runs it as a node; a workflow that runs another is stopped down to it',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const project = realpathSync(mkdtempSync(join(tmpdir(), 'workflow-release-')))
      writeFileSync(join(project, 'README.md'), '# project\n')
      const exitCode = await onReleaseTree(OPTIONS, async tree => {
        const { workspace, instance } = (await ok(tree, ['workspace', 'register', project])).body
        const at = ['--workspace', String(workspace), '--instance', String(instance)]
        const created = await ok(tree, [
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
          ...at,
        ])
        const parent = String(created.body['session'])
        const ask = planner(tree)
        const registry = await registryAs(tree, parent)
        const send = async (call: PlannedCall) => {
          const sent = await tree.cli(['send-input', '--session', parent, '--text', plan([call])])
          expect(sent.status, sent.stderr).toBe(0)
        }

        const published = await ask(
          parent,
          [write('workflows/triage/WORKFLOW.md', doc('triage', `input: ${CITY}\n`))],
          [write('workflows/triage/workflow.json', JSON.stringify(TRIAGE))],
          [write('workflows/holder/WORKFLOW.md', doc('holder'))],
          [write('workflows/holder/workflow.json', JSON.stringify(HOLDER))],
          [write('workflows/broken/WORKFLOW.md', doc('broken'))],
          [write('workflows/broken/workflow.json', JSON.stringify(BROKEN))],
          [write('workflows/fanout/WORKFLOW.md', doc('fanout'))],
          [write('workflows/fanout/workflow.json', JSON.stringify(FANOUT))],
          [write('workflows/scored/WORKFLOW.md', doc('scored', `outcome: ${SCORE}\n`))],
          [write('workflows/scored/workflow.json', JSON.stringify(SCORED))],
          [publish('op-wf-5', 'scored')],
          [extensions('categories', {})],
          [publish('op-wf-1', 'triage')],
          [publish('op-wf-2', 'holder')],
          [publish('op-wf-3', 'broken')],
          [publish('op-wf-4', 'fanout')],
          [extensions('show', { category: 'WorkflowDefinition', name: 'triage' })],
        )
        expect(published).toMatch(/^WorkflowDefinition\s/mu)
        expect(published).toMatch(/"id":"op-wf-1".*"changed":true/u)
        expect(published).toMatch(/"id":"op-wf-2".*"changed":true/u)
        expect(published).toMatch(/workflow\.json: [^\n]*think/u)
        expect(published).not.toMatch(/"id":"op-wf-3".*"changed":true/u)
        expect(published).toMatch(/"id":"op-wf-4".*"changed":true/u)
        expect(published).toContain('done OmneExtensions show')
        expect(published).toContain('照声明的形状写的 JSON')

        await send(run({ name: 'nope', input: 'anything' }))
        expect(await outcomesOf(tree, parent, 1)).toContain(
          'name: no published workflow definition of that name',
        )
        await send(run({ name: 'triage', input: 'not json' }))
        const unfit = await outcomesOf(tree, parent, 2)
        expect(unfit).toContain('input: it does not fit the shape the workflow declares: ')
        expect(unfit).toContain('the input is not JSON')
        expect(await registry.made()).toEqual([])

        await send(run({ name: 'triage', input: '{"city":"Paris"}' }))
        const named = await settledWhen(tree, parent, 'the outcome of the named workflow', seen =>
          seen.outcomes.includes('triaged: '),
        )
        expect(named.outcomes).toContain('triaged: ')
        const [first] = await registry.made()
        expect(first).toMatchObject({
          mode: 'workflow',
          state: 'reported',
          interrupted: null,
          callId: null,
          report: { text: 'triaged: {"city":"Paris"}' },
          loop: { definition: { name: 'triage', version: expect.stringMatching(/^sha256:/u) } },
        })

        await send(run({ name: 'fanout', input: 'go' }))
        const fanned = await settledWhen(
          tree,
          parent,
          'the outcome of the fanned out workflow',
          seen => seen.outcomes.includes('ok-c'),
        )
        expect(fanned.outcomes).toContain('ok-a')

        const read = (name: string, input: string, found: string) =>
          run({ graph: stepping(name, input, "'found ' + string(found)", found), input: 'go' })
        await send(read('scored', 'go', 'answer.data.score'))
        await settledWhen(tree, parent, 'the refusal of a field the answer does not have', seen =>
          seen.outcomes.includes('answer.data has no field score; it has dispatch, '),
        )
        await send(read('scored', 'go', 'answer.data.value.score'))
        await settledWhen(tree, parent, 'the outcome read by the shape of the inner one', seen =>
          seen.outcomes.includes('"report":"found 7"'),
        )
        await send(read('triage', '{"city":"Rome"}', 'answer.data.report'))
        await settledWhen(tree, parent, 'the outcome of the stepping workflow', seen =>
          seen.outcomes.includes('found triaged: {\\"city\\":\\"Rome\\"}'),
        )
        const outer = (await registry.made()).at(-1) as Dispatch
        const [inner] = await (await registryAs(tree, outer.session)).made()
        expect(inner).toMatchObject({
          mode: 'workflow',
          state: 'reported',
          report: { text: 'triaged: {"city":"Rome"}' },
          loop: { definition: { name: 'triage' } },
        })

        await send(run({ graph: stepping('holder', 'hold on', "'never'"), input: 'go' }))
        const held = [
          join(project, 'held-inner'),
          join(dirname(tree.storageRoot), 'workspace', 'held-inner'),
        ]
        await pollUntil(
          'the inner workflow to hold',
          () => held.some(file => existsSync(file)),
          holding => holding,
        )
        const stopped = (await registry.made()).at(-1) as Dispatch
        await send({
          tool: 'DynamicWorkflow',
          arguments: { command: 'stop', intent: 'stop it', params: { dispatch: stopped.id } },
        })
        const confirmed = await pollUntil(
          'the stop of the outer workflow to be confirmed',
          () => registry.shown(stopped.id),
          shown => shown.stop === 'confirmed',
        )
        expect(confirmed).toMatchObject({
          state: 'withdrawn',
          interrupted: { by: 'dispatcher', nodes: { done: ['take'], stopped: ['step'] } },
        })
        const [below] = await (await registryAs(tree, stopped.session)).made()
        if (below === undefined) throw new Error('the workflow node dispatched nothing')
        expect(below).toMatchObject({
          mode: 'workflow',
          state: 'withdrawn',
          stop: 'confirmed',
          interrupted: { by: 'dispatcher', nodes: { done: ['take'], stopped: ['hold'] } },
        })
        const under = await historyOf(tree, below.session)
        expect(under.filter(entry => entry.kind === 'run.terminal')).toHaveLength(
          under.filter(entry => entry.kind === 'run.started').length,
        )
      })
      expect(exitCode).toBe(0)
    },
  )
})
