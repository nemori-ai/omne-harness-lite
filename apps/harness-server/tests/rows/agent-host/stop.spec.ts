// @module-tag slow
import type { Plugin } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { createLoopRuntime } from '@omne-harness/agent'
import {
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeExecutionAttachmentId,
  decodeInputId,
  type AcceptedInput,
  type AgentInstanceId,
  type AgentLoopJournal,
  type AgentRegistrationHandle,
} from '@omne-harness/agent-contract'
import {
  agentInstanceProvisionKey,
  agentLoopJournalKey,
  agentInstancesKey,
  type AgentInstanceProvisionService,
  type AgentInstancesService,
} from '@omne-harness/agent-cordis-contract/cordis'
import {
  createAgentHostPluginOver,
  type AgentHostRuntimeFactory,
} from '@omne-harness/agent-host-local/testing'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { createAgentClock } from '../../../src/entry/agent-clock.ts'
import { hostTime } from '../../../src/entry/time.ts'
import { rowDeclarationOf } from '../../../src/row.ts'
import { agentHostRow, createAgentHostRowOver } from '../../../src/rows/agent-host/index.ts'
import { agentInstancesRow } from '../../../src/rows/agent-instances/index.ts'
import { monotonicClock } from '../../../src/shutdown.ts'
import type { StopResult } from '../../../src/types.ts'
import { declared, loadTree, makeBase, type LoadedTree } from '../session-fixtures/tree.ts'
import { disabledTelemetryRow } from '../telemetry/support.ts'
import {
  caller,
  definition,
  hostConfig,
  hostDoubles,
  principalObject,
  scope,
  type HostDoubles,
} from './doubles.ts'

const release: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const close of release.splice(0).reverse()) await close()
})

function ok<T>(outcome: Outcome<T, unknown>): T {
  if ('failure' in outcome) throw new Error(`expected success, got ${JSON.stringify(outcome)}`)
  return outcome.ok
}

type Script = 'drained' | 'unresolved' | 'hang'

type Duties = Readonly<{
  scripts: Script[]
  handles: Map<AgentInstanceId, AgentRegistrationHandle<unknown>>
  quiesced: AgentInstanceId[]
}>

function dutiesFactory(duties: Duties): AgentHostRuntimeFactory {
  return async (dependencies, options, reports) => {
    const made = createLoopRuntime(dependencies, options, reports)
    const handle = dependencies.registration
    if ('failure' in made || handle === null) return made
    const { instance } = options.binding
    duties.handles.set(instance, handle)
    return succeed({
      ...made.ok,
      async quiesce(input) {
        duties.quiesced.push(instance)
        const script = duties.scripts.shift() ?? 'drained'
        if (script === 'hang') return new Promise(() => {})
        if (script === 'unresolved')
          return succeed({ kind: 'unresolved', remaining: [], evidence: input.reason })
        const withdrawn = await handle.withdraw(input)
        if ('failure' in withdrawn)
          return fail({ kind: 'unavailable', owner: 'test-duties', diagnostic: 'withdraw' })
        return succeed({ kind: 'drained', remaining: [], evidence: input.reason })
      },
    })
  }
}

function heldInput(): AcceptedInput {
  return {
    id: ok(decodeInputId('row-stop-input')),
    content: {
      id: `msg_${'e'.repeat(24)}`,
      role: 'user',
      blocks: [
        { kind: 'text', id: 'blk_1', visibility: { toHuman: true, toModel: true }, text: 'go' },
      ],
    } as unknown as AcceptedInput['content'],
    source: { ...scope, record: 'input-source' },
    priority: 'ordinary',
  }
}

function newDuties(): Duties {
  return { scripts: [], handles: new Map(), quiesced: [] }
}

type Started = Readonly<{
  tree: LoadedTree
  provision: AgentInstanceProvisionService<string>
  directory: AgentInstancesService<string>
  doubles: HostDoubles
}>

async function start(row: Plugin): Promise<Started> {
  const base = makeBase()
  release.push(() => base.release())
  // A stop that is not answered asks again over time, so time passes here.
  const doubles = hostDoubles(null, createAgentClock(hostTime()))
  const tree = await loadTree({
    base,
    rows: [
      disabledTelemetryRow(),
      doubles.spec,
      declared(row, hostConfig),
      declared(agentInstancesRow),
    ],
    entryObjects: [principalObject()],
  })
  release.push(() => tree.dispose())
  expect(tree.allActive).toBe(true)
  return {
    tree,
    provision: tree.service<AgentInstanceProvisionService<string>>(agentInstanceProvisionKey)!,
    directory: tree.service<AgentInstancesService<string>>(agentInstancesKey)!,
    doubles,
  }
}

const acquire = async (started: Started) =>
  ok(await started.provision.acquire({ ...caller, scope, definition })).instance

async function shutdownOutcome(tree: LoadedTree): Promise<StopResult> {
  const report = await tree.shutdown()
  const outcome = report.outcomes.find(entry => entry.row === 'agent-host')
  expect(outcome?.phase).toBe('business')
  return outcome?.result as StopResult
}

function occupy(duties: Duties, instance: AgentInstanceId): void {
  duties.handles.get(instance)?.report({
    state: {
      kind: 'occupied',
      instance,
      execution: ok(decodeAgentExecutionId('row-stop-execution')),
      executionAttachment: ok(decodeExecutionAttachmentId('row-stop-attachment')),
    },
  })
}

describe('the agent-host row: ordered stop with the Agent factory of this release', () => {
  it('answers settled when no instance was built', { timeout: 60_000 }, async () => {
    const { tree } = await start(agentHostRow)
    expect(await shutdownOutcome(tree)).toEqual({ kind: 'settled' })
  })

  it(
    'answers settled when a live instance is idle, and the instance is withdrawn',
    { timeout: 60_000 },
    async () => {
      const started = await start(agentHostRow)
      const instance = await acquire(started)
      ok(await started.directory.resolve({ ...caller, instance }))
      expect(await shutdownOutcome(started.tree)).toEqual({ kind: 'settled' })
      expect(await started.directory.resolve({ ...caller, instance })).toHaveProperty('failure')
    },
  )

  it(
    'answers incomplete and names an instance whose slot an invoke with an unknown open holds',
    { timeout: 60_000 },
    async () => {
      const started = await start(agentHostRow)
      const instance = await acquire(started)
      const runtime = ok(await started.directory.resolve({ ...caller, instance }))
      started.doubles.controls.adoptions.define(definition, {
        definition: {
          category: 'AgentDefinition',
          type: 'master',
          summary: 'Works on what the person asks for.',
          name: 'stop',
          references: [],
          attributes: [],
        },
        extensions: [],
      })
      const loops = started.tree.service<AgentLoopJournal<string>>(agentLoopJournalKey)!
      loops.openLoop = async input => fail({ kind: 'commit-unknown', operation: input.operation })
      const invoked = await runtime.invoke({
        ...caller,
        execution: ok(decodeAgentExecutionId('row-stop-execution')),
        operation: ok(decodeAgentOperationId('row-stop-invoke')),
        initial: [heldInput()],
        grant: null,
        attendance: 'attended',
      })
      expect(invoked).toMatchObject({ failure: { kind: 'commit-unknown' } })
      const result = await shutdownOutcome(started.tree)
      expect(result).toEqual({
        kind: 'incomplete',
        detail: expect.stringContaining(`${instance}: quiesce left 1 execution(s) unresolved`),
      })
    },
  )
})

describe('the agent-host row: ordered stop over a runtime that drains', () => {
  it('is the same row as `agentHostRow`', () => {
    const row = createAgentHostRowOver(() => createAgentHostPluginOver(dutiesFactory(newDuties())))
    // Each row has its own entries; what they are entries of is the same.
    const told = (declaration: ReturnType<typeof rowDeclarationOf>) => ({
      ...declaration,
      entries: declaration?.entries?.map(entry => entry.key),
    })
    expect(told(rowDeclarationOf(row))).toEqual(told(rowDeclarationOf(agentHostRow)))
  })

  it(
    'answers settled when an idle and an occupied instance both drain, and refuses acquire after',
    { timeout: 60_000 },
    async () => {
      const duties = newDuties()
      const started = await start(
        createAgentHostRowOver(() => createAgentHostPluginOver(dutiesFactory(duties))),
      )
      const idle = await acquire(started)
      const busy = ok(
        await started.provision.acquire({
          ...caller,
          scope: { ...scope, record: 'slot-other' },
          definition,
        }),
      ).instance
      occupy(duties, busy)
      const frozen = started.tree.registry.freeze()
      const handle = frozen.live.get('agent-host' as never)?.handle
      expect(handle).toBeDefined()
      expect(await handle!.stop(monotonicClock.now() + 5_000)).toEqual({ kind: 'settled' })
      expect([...duties.quiesced].sort()).toEqual([idle, busy].sort())
      for (const instance of [idle, busy])
        expect(await started.directory.resolve({ ...caller, instance })).toHaveProperty('failure')
      expect(await started.provision.acquire({ ...caller, scope, definition })).toMatchObject({
        failure: { kind: 'unavailable', owner: 'agent-host' },
      })
    },
  )

  it(
    'answers incomplete and names the instance whose quiesce is unresolved',
    { timeout: 60_000 },
    async () => {
      const duties = newDuties()
      const started = await start(
        createAgentHostRowOver(() => createAgentHostPluginOver(dutiesFactory(duties))),
      )
      const instance = await acquire(started)
      duties.scripts.push(...Array<Script>(100).fill('unresolved'))
      const result = await shutdownOutcome(started.tree)
      expect(result).toEqual({
        kind: 'incomplete',
        detail: expect.stringContaining(`${instance}: quiesce left 0 execution(s) unresolved`),
      })
    },
  )

  it(
    'tells the host how long it has: until the deadline, less what it leaves to the rows after it',
    { timeout: 60_000 },
    async () => {
      const told: number[] = []
      const started = await start(
        createAgentHostRowOver(() => {
          const plugin = createAgentHostPluginOver(dutiesFactory(newDuties()))
          const { quiesceAll } = plugin
          return Object.assign(plugin, {
            quiesceAll(input: Parameters<typeof quiesceAll>[0]) {
              told.push(input.left())
              return quiesceAll(input)
            },
          })
        }),
      )
      const handle = started.tree.registry.freeze().live.get('agent-host' as never)?.handle
      const before = monotonicClock.now()
      await handle!.stop(before + 300_000)
      expect(told).toHaveLength(1)
      expect(told[0]).toBeLessThanOrEqual(299_000)
      expect(told[0]).toBeGreaterThanOrEqual(299_000 - (monotonicClock.now() - before))
    },
  )

  it(
    'answers incomplete at its deadline when a quiesce gives no answer',
    { timeout: 60_000 },
    async () => {
      const duties = newDuties()
      const started = await start(
        createAgentHostRowOver(() => createAgentHostPluginOver(dutiesFactory(duties))),
      )
      const instance = await acquire(started)
      duties.scripts.push('hang')
      const handle = started.tree.registry.freeze().live.get('agent-host' as never)?.handle
      const result = await handle!.stop(monotonicClock.now() + 200)
      expect(result).toEqual({
        kind: 'incomplete',
        detail: expect.stringContaining(`${instance}: quiesce gave no answer before the deadline`),
      })
    },
  )
})
