// @module-tag slow
// Starts the release tree: one workflow is stopped from each of its three entries, and one with an agent node is stopped down to its child.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Dispatch } from '@omne-harness/dispatch-contract'
import { writeJsonText } from '@omne-harness/json-text'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { plan, plannedFollowing, type PlannedCall } from '../../support/planned-model.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { registryAs, settledWhen } from './release-support.ts'

const inWorkspace = (tree: ReleaseTree, file: string) =>
  join(dirname(tree.storageRoot), 'workspace', file)
const holdScript = (tag: string) =>
  `: > held-${tag}; while [ ! -f never-${tag} ]; do sleep 0.1; done`
const CHILD_WORK = 'HOLD-FOR-THE-WORKFLOW'
const childHold = {
  id: 'c_hold_d',
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'hold',
    params: { script: holdScript('d') },
  }),
}
/** The session that plans follows its plan; the agent a node hands the work to holds in one Shell call. */
const script: GatewayScript = request => {
  const { asked } = request
  if (!asked.mentions(CHILD_WORK) || asked.mentions('PLAN ')) return plannedFollowing(request)
  return toolCallsByRequest(() => (asked.mentions(childHold.id) ? [] : [childHold]))(request)
}

const OPTIONS = {
  script,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder', 'run.call-recorded'],
} as const

const leave = { to: 'end' }
const end = {
  kind: 'finish',
  reply: "'released'",
  exits: { vetoed: { to: 'end', back: 'budget' } },
}

/** Takes its input, then waits in a Shell call for a file nobody writes: only a stop ends it. */
const holding = (tag: string) => ({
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
        params: { script: holdScript(tag) },
      }),
      exits: { result: leave, failed: leave, blocked: leave },
    },
    end,
  },
})
/** Takes its input, then hands an agent the work of holding in a Shell call. */
const delegating = {
  start: 'take',
  vars: {},
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'ask' } } },
    ask: {
      kind: 'agent',
      agent: '"coding"',
      instruction: JSON.stringify(CHILD_WORK),
      exits: { report: leave, failed: leave, withdrawn: leave, blocked: leave },
    },
    end,
  },
}

const run = (graph: object): PlannedCall => ({
  tool: 'DynamicWorkflow',
  arguments: {
    command: 'run',
    intent: 'run the workflow',
    params: { graph, input: 'the eight items' },
  },
})
const STOPPED = { done: ['take'], stopped: ['hold'] }

describe('a workflow stopped on the release tree (C307, C308, C306)', () => {
  it(
    'stops the same way from each entry, waits for every node to end, says who stopped it and which nodes finished and which were stopped; a stopped agent node is withdrawn down to its child, and its session runs no second time; the archive of the session that started it stops it too',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const exitCode = await onReleaseTree(OPTIONS, async tree => {
        const parent = await tree.startSession('workflows to stop')
        const registry = await registryAs(tree, parent)
        const send = async (call: PlannedCall) => {
          const sent = await tree.cli(['send-input', '--session', parent, '--text', plan([call])])
          expect(sent.status, sent.stderr).toBe(0)
        }
        const started = async (tag: string, graph: object): Promise<Dispatch> => {
          const before = (await registry.made()).length
          await send(run(graph))
          await pollUntil(
            `the workflow ${tag} to hold`,
            () => existsSync(inWorkspace(tree, `held-${tag}`)),
            held => held,
          )
          const made = await registry.made()
          expect(made).toHaveLength(before + 1)
          return made.at(-1) as Dispatch
        }
        const confirmed = (dispatch: Dispatch) =>
          pollUntil(
            `the stop of ${dispatch.id} to be confirmed`,
            () => registry.shown(dispatch.id),
            shown => shown.stop === 'confirmed',
          )

        const a = await started('a', holding('a'))
        await send({
          tool: 'DynamicWorkflow',
          arguments: { command: 'stop', intent: 'stop it', params: { dispatch: a.id } },
        })
        const byStop = await confirmed(a)

        const b = await started('b', holding('b'))
        const runOf = (await historyOf(tree, b.session)).find(entry => entry.kind === 'run.started')
        const cancelled = await tree.cli([
          'cancel-run',
          '--session',
          b.session,
          '--run',
          String(runOf?.payload['run']),
          '--urgency',
          'graceful',
          '--tenant',
          savedTenant(tree.home),
        ])
        expect(cancelled.status, cancelled.stderr).toBe(0)
        const byCarrier = await confirmed(b)

        const c = await started('c', holding('c'))
        const listed = await tree.cli(['calls', 'list', '--session', parent, '--json'])
        expect(listed.status, listed.stderr).toBe(0)
        const calls = (
          JSON.parse(listed.stdout) as { body: { calls: { producer: { call: string } }[] } }
        ).body.calls
        const reference = calls.map(item => item.producer.call).find(ref => ref.includes(c.call))
        if (reference === undefined) throw new Error('the workflow call is not in the background')
        const stopCall = await tree.cli(['calls', 'stop', '--session', parent, '--call', reference])
        expect(stopCall.status, stopCall.stderr).toBe(0)
        const byCall = await confirmed(c)

        const outcomes = [byStop, byCarrier, byCall]
        expect(outcomes.map(item => item.interrupted?.by)).toEqual([
          'dispatcher',
          'carrier',
          'call-stopped',
        ])
        expect(
          outcomes.map(item => [item.state, item.stop, item.report, item.interrupted?.nodes]),
        ).toEqual([...Array(3)].map(() => ['withdrawn', 'confirmed', null, STOPPED]))

        const told = await settledWhen(tree, parent, 'the interrupted outcome', seen =>
          seen.outcomes.includes('interrupted'),
        )
        expect(told.outcomes).toContain('interrupted by the session that started it')
        const closed = await settledWhen(tree, parent, 'the end of the stopped call', seen =>
          seen.outcomes.includes('The workflow stops with this call'),
        )
        expect(closed.outcomes).not.toContain('still running')

        const d = await started('d', delegating)
        await send({
          tool: 'DynamicWorkflow',
          arguments: { command: 'stop', intent: 'stop it', params: { dispatch: d.id } },
        })
        expect(await confirmed(d)).toMatchObject({
          interrupted: { by: 'dispatcher', nodes: { done: ['take'], stopped: ['ask'] } },
        })
        const below = await registryAs(tree, d.session)
        const [child] = await below.made()
        if (child === undefined) throw new Error('the agent node dispatched nothing')
        expect(child).toMatchObject({ state: 'withdrawn', stop: 'confirmed' })
        const under = await historyOf(tree, child.session)
        expect(under.filter(entry => entry.kind === 'run.terminal')).toHaveLength(
          under.filter(entry => entry.kind === 'run.started').length,
        )
        const records = (await historyOf(tree, d.session))
          .filter(entry => entry.kind === 'run.call-recorded')
          .map(entry => entry.payload['record'] as { node: string; outcome: { kind: string } })
        expect(records.map(record => [record.node, record.outcome.kind])).toContainEqual([
          'ask',
          'withdrawn',
        ])
        await pollUntil(
          'every call of the carrier to have its end',
          async () => {
            const open = await tree.cli([
              'calls',
              'list',
              '--session',
              d.session,
              '--json',
              '--tenant',
              savedTenant(tree.home),
            ])
            return (JSON.parse(open.stdout) as { body: { calls: unknown[] } }).body.calls
          },
          open => open.length === 0,
        )
        const asked = (await historyOf(tree, d.session)).find(
          entry =>
            entry.kind === 'run.call-recorded' &&
            (entry.payload['record'] as { node: string }).node === 'ask',
        )
        if (asked === undefined) throw new Error('the agent node left no record')
        const read = await tree.clients.session['read-call-record']({
          tenant: tenantOf(savedTenant(tree.home)),
          session: d.session,
          entry: asked.entryId,
        })
        if (read.outcome !== 'succeeded') throw new Error(`read-call-record ${read.outcome}`)
        expect(writeJsonText(read.body.request)).toContain(CHILD_WORK)
        expect(JSON.parse(writeJsonText(read.body.answer))).toEqual({ kind: 'withdrawn' })
        const runs = (await historyOf(tree, d.session)).filter(
          entry => entry.kind === 'run.started',
        )
        expect(runs).toHaveLength(1)

        const e = await started('e', holding('e'))
        expect(await tree.archive(parent)).toHaveProperty('ok')
        expect(await confirmed(e)).toMatchObject({
          state: 'withdrawn',
          report: null,
          interrupted: { by: 'dispatcher-archived', nodes: STOPPED },
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})
