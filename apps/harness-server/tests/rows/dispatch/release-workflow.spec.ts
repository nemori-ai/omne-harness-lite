// @module-tag slow
// Starts the release tree: an agent runs a graph as a workflow, in a session of its own.
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-model.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree } from '../../support/release-tree.ts'
import { outcomesOf, registryAs, settledWhen } from './release-support.ts'

const OPTIONS = {
  script: plannedFollowing,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

const end = (reply: string) => ({
  kind: 'finish',
  reply,
  exits: { vetoed: { to: 'end', back: 'budget' } },
})
/** Says back the one input it takes: only the graph could have said this line, and only with that input. */
const ECHO = {
  start: 'take',
  vars: { heard: null },
  nodes: {
    take: {
      kind: 'take',
      exits: { taken: { set: { heard: "answer.inputs.map(m, m.text).join('')" }, to: 'end' } },
    },
    end: end("'heard: ' + heard"),
  },
}
const GIVES_UP = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'give_up' } } },
    give_up: { kind: 'fail', reason: "'the items are not there'" },
  },
}
/** Computes its reply and never takes the input: the run could never finish, so run refuses it. */
const COMPUTES = {
  start: 'end',
  vars: {},
  nodes: { end: end("'computed without the input'") },
}
/** Fails before it takes the input: its one run is still the whole of the workflow. */
const REFUSES = {
  start: 'give_up',
  vars: {},
  nodes: { give_up: { kind: 'fail', reason: "'the sums do not match'" } },
}
/** A take that waits for a person and a model node: neither is a node a workflow has. */
const WRONG = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', wait: true, exits: { taken: { to: 'think' } } },
    think: { kind: 'model', exits: { replied: { to: 'end' } } },
    end: end("'done'"),
  },
}

const run = (graph: object, input: string): PlannedCall => ({
  tool: 'DynamicWorkflow',
  arguments: { command: 'run', intent: 'run the workflow', params: { graph, input } },
})

type Tree = Parameters<Parameters<typeof onReleaseTree>[1]>[0]

async function waitsForNobody(tree: Tree, session: string) {
  const target = { tenant: tenantOf(savedTenant(tree.home)), session }
  expect(await tree.clients.session['read-waiting'](target)).toMatchObject({
    outcome: 'succeeded',
    body: { waiting: null },
  })
  const pending = await tree.clients.session['read-pending']({ ...target, after: null, limit: 10 })
  expect(pending).toMatchObject({ outcome: 'succeeded', body: { inputs: [] } })
}

describe('a workflow on the release tree (C305, C306, C307)', () => {
  it(
    'a graph that does not check is refused with every place and leaves no dispatch and no session; one that checks runs once in a session of its own and its final reply is the outcome; one that fails says the node it stopped at, and its session waits for nobody',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const exitCode = await onReleaseTree(OPTIONS, async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const parent = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const sessions = async () => {
          const listed = await tree.cli(['list-sessions'])
          expect(listed.status, listed.stderr).toBe(0)
          return (JSON.parse(listed.stdout) as { body: { sessions: unknown[] } }).body.sessions
        }
        const send = async (call: PlannedCall) => {
          const sent = await tree.cli(['send-input', '--session', parent, '--text', plan([call])])
          expect(sent.status, sent.stderr).toBe(0)
        }
        const before = (await sessions()).length
        const registry = await registryAs(tree, parent)

        await send(run(WRONG, 'anything'))
        const refusal = await outcomesOf(tree, parent, 1)
        expect(refusal).toMatch(/did not run: [^\n]* to correct\. graph: /u)
        expect(refusal).toMatch(/take[^\n]*wait/u)
        expect(refusal).toMatch(/think[^\n]*model/u)
        expect(await registry.made()).toEqual([])
        expect(await sessions()).toHaveLength(before)

        await send(run(ECHO, 'the eight items'))
        const echoed = await settledWhen(tree, parent, 'the outcome of the workflow', seen =>
          seen.outcomes.includes('heard: the eight items'),
        )
        expect(echoed.outcomes).toContain('"report":"heard: the eight items"')
        const [first] = await registry.made()
        expect(first).toMatchObject({
          mode: 'workflow',
          state: 'reported',
          agent: 'general-purpose',
          report: { text: 'heard: the eight items', origin: 'final-reply' },
        })
        if (first === undefined) throw new Error('no workflow')
        const target = { tenant: tenantOf(savedTenant(tree.home)), session: first.session }
        expect(await tree.clients.session['read-loop-selection'](target)).toMatchObject({
          outcome: 'succeeded',
          body: { loop: expect.stringMatching(/^sha256:/u), selected: 'graph' },
        })
        expect(await sessions()).toHaveLength(before + 1)

        await send(run(GIVES_UP, 'the eight items'))
        const failed = await settledWhen(tree, parent, 'the failure of the workflow', seen =>
          seen.outcomes.includes('give_up'),
        )
        expect(failed.outcomes).toContain(
          'run-failed: the run failed at node give_up: the items are not there',
        )
        const second = (await registry.made())[1]
        expect(second).toMatchObject({ mode: 'workflow', state: 'failed' })
        if (second === undefined) throw new Error('no failed workflow')
        await waitsForNobody(tree, second.session)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'a graph that can finish before it takes its input is refused with that finish; one that fails before it takes the input ends the workflow with its one run and says the node it stopped at',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const exitCode = await onReleaseTree(OPTIONS, async tree => {
        const created = await tree.cli([
          'create-session',
          '--definition',
          'general-purpose',
          '--model',
          'anthropic/claude-sonnet-5.6',
        ])
        expect(created.status, created.stderr).toBe(0)
        const parent = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const send = async (call: PlannedCall) => {
          const sent = await tree.cli(['send-input', '--session', parent, '--text', plan([call])])
          expect(sent.status, sent.stderr).toBe(0)
        }
        const registry = await registryAs(tree, parent)

        await send(run(COMPUTES, 'the eight items'))
        const refusal = await outcomesOf(tree, parent, 1)
        expect(refusal).toMatch(/did not run: [^\n]* to correct\. graph: /u)
        expect(refusal).toContain(
          'node end: the run can reach this finish before it takes its input',
        )
        expect(await registry.made()).toEqual([])

        await send(run(REFUSES, 'the eight items'))
        const failed = await settledWhen(tree, parent, 'the failure of the workflow', seen =>
          seen.outcomes.includes('give_up'),
        )
        expect(failed.outcomes).toContain(
          'run-failed: the run failed at node give_up: the sums do not match',
        )
        const only = (await registry.made())[0]
        expect(only).toMatchObject({ mode: 'workflow', state: 'failed' })
        if (only === undefined) throw new Error('no failed workflow')
        await waitsForNobody(tree, only.session)
      })
      expect(exitCode).toBe(0)
    },
  )
})
