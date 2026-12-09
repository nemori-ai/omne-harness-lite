import { describe, expect, it } from 'vitest'
import {
  createLoopRuntime,
  type AgentDependencies,
  type AgentRuntimeOptions,
} from '@omne-harness/agent'
import { createScriptedAccessCheck } from '@omne-harness/agent/testing'
import type {
  AgentDefinition,
  AgentExecutionId,
  AgentInstanceId,
  AgentOperationId,
  AgentState,
  LoopData,
} from '@omne-harness/agent-contract'
import { straightLoop } from '@omne-harness/agent-contract/testing'
import type { ContentBlock } from '@omne-harness/content-block'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { createHaltLedger, DEFAULT_HALT_LIMIT, HALT_LEDGER_EXECUTIONS } from '../src/halt-ledger.ts'
import { engineReports, routingHold, withLoops, type HostLoops } from '../src/loop-routing.ts'
import { caller, definitions, hostConfig, ok, scope, tenants } from './host-support.ts'

const INSTANCE = 'agent-instance-routing' as AgentInstanceId
const reason = { owner: 'test', record: 'stop', revision: '1', digest: 'sha256:stop' }

// The engine the host makes for an instance, over a journal that attaches nothing and a loop record kept or not.
async function routed(
  choice: Readonly<{ kind: 'none' }> | Readonly<{ kind: 'named'; name: string }>,
  kept: 'loop' | 'checkpoint' = 'checkpoint',
  adopting: Readonly<{
    definition?: Partial<AgentDefinition>
    graphs?: Record<string, LoopData>
  }> = {},
) {
  const asked: string[] = []
  const warned: string[] = []
  const access = createScriptedAccessCheck<unknown>()
  // What the engine checks at its creation is there; no case here calls any port but these.
  const capabilities = { coordination: 'standalone', participants: new Set() }
  const required = [
    'models',
    'adoptions',
    'conditions',
    'requests',
    'selection',
    'handoff',
    'clock',
  ]
  const dependencies = {
    ...Object.fromEntries(required.map(name => [name, {}])),
    access: access.port,
    adoptions: {
      resolve: async () =>
        succeed({ definition: { references: [], ...adopting.definition }, extensions: [] }),
    },
    handoff: {
      prepare: async () => {
        asked.push('handoff')
        return fail({ kind: 'unavailable', owner: 'test', diagnostic: 'no handoff here' })
      },
    },
    registration: {
      instance: INSTANCE,
      withdraw: async () => {
        asked.push('withdraw')
        return succeed({ state: 'withdrawn' })
      },
    },
    journal: {
      capabilities,
      attach: async () => {
        asked.push('attach')
        return fail({ kind: 'unavailable', owner: 'test', diagnostic: 'no attachment here' })
      },
    },
  } as unknown as AgentDependencies<unknown, ContentBlock>
  const options = {
    binding: { instance: INSTANCE, tenant: tenants.a, scope, definition: definitions.first },
    configuration: hostConfig,
  } as unknown as AgentRuntimeOptions
  const loops = {
    selection: { read: async () => succeed(choice) },
    definitions: {
      resolve: async ({ name }: { name: string }) => {
        asked.push(`resolve ${name}`)
        const graph = adopting.graphs?.[name]
        return graph === undefined
          ? fail({ kind: 'unavailable', owner: 'test', diagnostic: `no loop is named ${name}` })
          : succeed({
              name,
              version: '1',
              definition: { name, summary: name, description: name, graph, points: [] },
            })
      },
      facts: async () => succeed({ definitions: { kind: 'any' }, modelKinds: { kind: 'any' } }),
    },
    journal: {
      loadLoop: async () =>
        kept === 'loop'
          ? succeed({ entries: [] })
          : fail({ kind: 'invalid', field: 'execution', reason: 'only a checkpoint' }),
    },
  } as unknown as HostLoops
  const host = {
    hold() {},
    release() {},
    report() {},
    warn: (line: string) => warned.push(line),
    failed() {},
  }
  const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
  const make = async (reports: Parameters<typeof createLoopRuntime>[2]) =>
    createLoopRuntime({ ...dependencies, loops }, options, reports)
  const provider = ok(await withLoops(make, options.binding, loops, host, { halts }))
  return { provider, asked, warned, halts, access }
}

const EXECUTION = 'exec-stopping' as AgentExecutionId
const REFUSED = { kind: 'invalid', field: 'storage', reason: 'command_limit' } as const
const FAULT = {
  kind: 'node-failed',
  category: 'exception',
  failureKind: 'invalid',
  diagnostic: 'boom',
  at: 'now',
  cause: { owner: 'agent', record: 'run/loop/stopped', revision: '1', digest: 'sha256:x' },
} as const

describe('which loop an invoke adopts, and whether it fits the definition (Agent SPEC「选与采用」, AG-53)', () => {
  const reads = straightLoop(['take', ['tool', 'read_file', { path: 'README.md' }]], {
    finish: 'read',
  })
  const invoke = (provider: Awaited<ReturnType<typeof routed>>['provider']) =>
    provider.runtime.invoke({
      ...caller('a'),
      execution: 'exec-adopting' as AgentExecutionId,
      operation: 'invoke-adopting' as AgentOperationId,
      initial: [],
      grant: null,
      attendance: 'attended',
    } as never)
  const files = { capability: { category: 'tool', name: 'read_file' } }

  it('a session that chose none adopts the default loop of its definition', async () => {
    const { provider, asked } = await routed({ kind: 'none' }, 'checkpoint', {
      definition: { defaultLoop: 'reads', references: [files] },
      graphs: { reads },
    })
    await invoke(provider)
    expect(asked[0]).toBe('resolve reads')
  })

  it('a session that chose none, under a definition that names no default, adopts the official loop: the port is not asked', async () => {
    const { provider, asked } = await routed({ kind: 'none' }, 'checkpoint', { graphs: { reads } })
    await invoke(provider)
    expect(asked.filter(line => line.startsWith('resolve'))).toEqual([])
  })

  it('the loop the session chose comes before the default of the definition', async () => {
    const { provider, asked } = await routed({ kind: 'named', name: 'reads' }, 'checkpoint', {
      definition: { defaultLoop: 'other', references: [files] },
      graphs: { reads, other: reads },
    })
    await invoke(provider)
    expect(asked[0]).toBe('resolve reads')
  })

  it('a loop that fits is past the judgment: the next refusal is of the inputs, not of the loop', async () => {
    const { provider, asked } = await routed({ kind: 'named', name: 'reads' }, 'checkpoint', {
      definition: { references: [files], allowedLoops: ['reads', 'default'] },
      graphs: { reads },
    })
    expect(await invoke(provider)).toMatchObject({ failure: { kind: 'invalid', field: 'initial' } })
    expect(asked).toEqual(['resolve reads'])
  })

  it('a loop that names a tool the definition does not reference: the basis is unavailable, it says what is missing, nothing is opened', async () => {
    const { provider, asked } = await routed({ kind: 'named', name: 'reads' }, 'checkpoint', {
      graphs: { reads },
    })
    expect(await invoke(provider)).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'agent-definition',
        diagnostic:
          'the loop reads does not fit this Agent definition: the definition references no tool named read_file',
      },
    })
    expect(asked).toEqual(['resolve reads'])
  })

  it('a loop outside the scope the definition writes is refused the same way, and the official loop is not adopted instead', async () => {
    const { provider, asked } = await routed({ kind: 'named', name: 'reads' }, 'checkpoint', {
      definition: { references: [files], allowedLoops: ['default'] },
      graphs: { reads },
    })
    expect(await invoke(provider)).toMatchObject({
      failure: {
        kind: 'unavailable',
        owner: 'agent-definition',
        diagnostic: expect.stringContaining('the definition does not allow the loop reads'),
      },
    })
    expect(asked).toEqual(['resolve reads'])
  })

  it('the default of the definition is judged like a chosen loop', async () => {
    const { provider } = await routed({ kind: 'none' }, 'checkpoint', {
      definition: { defaultLoop: 'reads' },
      graphs: { reads },
    })
    expect(await invoke(provider)).toMatchObject({ failure: { owner: 'agent-definition' } })
  })
})

describe('the runtime the host makes for an instance: the engine alone', () => {
  it('answers the refusal of the factory as it is', async () => {
    const refusal = { kind: 'invalid', field: 'options', reason: 'refused' } as const
    const host = { hold() {}, release() {}, report() {}, warn() {}, failed() {} }
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const loops = { selection: { read: async () => succeed({ kind: 'none' }) } } as never
    const binding = { instance: INSTANCE, tenant: tenants.a }
    expect(await withLoops(async () => fail(refusal), binding, loops, host, { halts })).toEqual(
      fail(refusal),
    )
  })

  it('quiesces the engine, which withdraws the registration of the instance; an invoke after it meets a draining runtime', async () => {
    const { provider, asked } = await routed({ kind: 'named', name: 'script' })
    const quiesced = await provider.control.quiesce({
      ...caller('a'),
      operation: 'quiesce-1' as AgentOperationId,
      reason,
    })
    expect(quiesced).toMatchObject({ ok: { kind: 'drained', remaining: [] } })
    expect(asked).toEqual(['withdraw'])
    const invoked = await provider.runtime.invoke({
      ...caller('a'),
      execution: 'exec-after-quiesce' as AgentExecutionId,
      operation: 'invoke-1' as AgentOperationId,
      initial: [],
      grant: null,
      attendance: 'attended',
    } as never)
    expect(invoked).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('draining') },
    })
  })

  it('hands an invoke with no loop chosen to the engine as well: after a quiesce it meets the draining engine', async () => {
    const { provider } = await routed({ kind: 'none' })
    await provider.control.quiesce({
      ...caller('a'),
      operation: 'quiesce-2' as AgentOperationId,
      reason,
    })
    const invoked = await provider.runtime.invoke({
      ...caller('a'),
      execution: 'exec-unchosen' as AgentExecutionId,
      operation: 'invoke-2' as AgentOperationId,
      initial: [],
      grant: null,
      attendance: 'attended',
    } as never)
    expect(invoked).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('draining') },
    })
  })

  it('refuses the resume of an execution that keeps only a checkpoint, as the record read answers, and attaches nothing (AG-45)', async () => {
    const { provider, asked } = await routed({ kind: 'none' }, 'checkpoint')
    const resumed = await provider.runtime.resume({
      ...caller('a'),
      execution: 'exec-checkpoint' as AgentExecutionId,
      operation: 'resume-checkpoint' as AgentOperationId,
      recovery: null,
      grant: null,
    } as never)
    expect(resumed).toEqual(
      fail({ kind: 'invalid', field: 'execution', reason: 'only a checkpoint' }),
    )
    expect(asked).toEqual([])
  })

  it("serves the engine's observation: idle, then retired once a quiesce drained it", async () => {
    const { provider } = await routed({ kind: 'none' })
    const watch = new AbortController()
    const seen = provider.observation.observe({ ...caller('a'), signal: watch.signal })
    const next = async () => (await seen[Symbol.asyncIterator]().next()).value
    expect(await next()).toEqual({ kind: 'state', value: { kind: 'idle', instance: INSTANCE } })
    await provider.control.quiesce({
      ...caller('a'),
      operation: 'quiesce-3' as AgentOperationId,
      reason,
    })
    expect(await next()).toEqual({ kind: 'ended', reason: 'retired' })
  })
})

describe('what the host does with the reports of the loop engine', () => {
  const binding = { instance: INSTANCE, tenant: tenants.a }
  const named = tenantCodec.encode(tenants.a)
  const tenantText = named.ok ? named.value : 'unencodable'

  it('warns for each dependency wait the engine reports, naming the step, the owner and why', () => {
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const warned: string[] = []
    const host = { warn: (line: string) => warned.push(line), failed() {} }
    const reports = engineReports(binding, host, { halts }, () => undefined)
    const down = { kind: 'unavailable', owner: 'agentConditions', diagnostic: 'down' } as const
    reports.waiting(EXECUTION, down, 0)
    expect(warned).toEqual([
      `agent run waits for a dependency: tenant=${tenantText} instance=${INSTANCE} ` +
        `execution=${EXECUTION} step=call-0 owner=agentConditions diagnostic=down`,
    ])
    expect(halts.refusal(EXECUTION)).toBeNull()
  })

  it('keeps the failure of each stop by execution, as the quiesce record names it', () => {
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const entry = {
      reported: { kind: 'idle' } as AgentState,
      failedRuns: new Map<string, string>(),
    }
    const keep = { arm() {}, disarm() {}, warn() {} }
    const reports = engineReports(binding, routingHold(entry, keep), { halts }, () => undefined)
    reports.stopped(EXECUTION, null, 2, false)
    expect(entry.failedRuns.size).toBe(0)
    reports.stopped(EXECUTION, REFUSED, 2, false)
    expect([...entry.failedRuns]).toEqual([[EXECUTION, 'failure=invalid']])
  })

  it('warns once per stop and counts the stops at one step against haltLimit; a failed end forgets them', () => {
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const warned: string[] = []
    let settled = 0
    const host = { warn: (line: string) => warned.push(line), failed() {} }
    const reports = engineReports(binding, host, { halts }, () => {
      settled += 1
    })
    reports.stopped(EXECUTION, null, 2, false)
    expect(warned).toEqual([])
    for (let stop = 0; stop < DEFAULT_HALT_LIMIT; stop += 1)
      reports.stopped(EXECUTION, REFUSED, 2, false)
    expect(settled).toBe(DEFAULT_HALT_LIMIT + 1)
    expect(warned).toHaveLength(DEFAULT_HALT_LIMIT)
    expect(warned[0]).toContain(`instance=${INSTANCE} execution=${EXECUTION} step=call-2 failure=`)
    expect(warned[0]).toContain('failure=invalid diagnostic=field storage: command_limit')
    expect(halts.refusal(EXECUTION)).toEqual({
      kind: 'invalid',
      field: 'execution',
      reason: 'halted 3 times at call-2 on invalid',
    })
    reports.endedFailed(EXECUTION, FAULT)
    expect(halts.refusal(EXECUTION)).toBeNull()
    expect(warned.at(-1)).toContain(`agent run ended with a failure: tenant=`)
    expect(warned.at(-1)).toContain(
      `execution=${EXECUTION} failure=node-failed category=exception kind=invalid node=- diagnostic=boom`,
    )
    reports.endedFailed(EXECUTION, { ...FAULT, node: 'both/read' })
    expect(warned.at(-1)).toContain('kind=invalid node=both/read diagnostic=boom')
  })

  it('starts the count again when the record moved on between two stops', () => {
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const host = { warn: () => undefined, failed() {} }
    const reports = engineReports(binding, host, { halts }, () => undefined)
    reports.stopped(EXECUTION, REFUSED, 2, false)
    reports.stopped(EXECUTION, REFUSED, 2, false)
    reports.stopped(EXECUTION, REFUSED, 3, false)
    expect(halts.refusal(EXECUTION)).toBeNull()
  })

  it('refuses the resume of a loop execution that stopped the limit of times, with a warn, and asks no runtime', async () => {
    const { provider, halts, warned, access } = await routed({ kind: 'none' }, 'loop')
    for (let stop = 0; stop < DEFAULT_HALT_LIMIT; stop += 1)
      halts.record(EXECUTION, { step: 'call-2', failure: 'invalid', closing: false })
    const reason = 'halted 3 times at call-2 on invalid'
    const resumed = await provider.runtime.resume({
      ...caller('a'),
      execution: EXECUTION,
      operation: 'resume-limit' as AgentOperationId,
      recovery: null,
      grant: null,
    } as never)
    expect(resumed).toEqual({ failure: { kind: 'invalid', field: 'execution', reason } })
    expect(warned).toEqual([`agent run is not resumed: execution=${EXECUTION} ${reason}`])
    expect(access.check.calls).toEqual([])
  })

  it('hands the engine, with a close, what it counted of the closing of that execution: nothing until the stops of closing at one step reach the limit', async () => {
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const closed: unknown[] = []
    const engine = {
      state: () => ({ kind: 'idle', instance: INSTANCE }),
      close: async (input: unknown) => {
        closed.push(input)
        return succeed({ kind: 'closing' })
      },
    }
    const host = { hold() {}, release() {}, report() {}, warn() {}, failed() {} }
    let reports: Parameters<typeof createLoopRuntime>[2] | undefined
    const provider = ok(
      await withLoops(
        async given => {
          reports = given
          return succeed(engine as never)
        },
        { instance: INSTANCE, tenant: tenants.a },
        { selection: { read: async () => succeed({ kind: 'none' }) } } as never,
        host,
        { halts },
      ),
    )
    const target = { ...caller('a'), execution: EXECUTION } as never
    for (let stop = 0; stop < DEFAULT_HALT_LIMIT; stop += 1)
      reports?.stopped(EXECUTION, REFUSED, 2, false)
    await provider.runtime.close(target)
    for (let stop = 0; stop < DEFAULT_HALT_LIMIT; stop += 1)
      reports?.stopped(EXECUTION, REFUSED, 2, true)
    await provider.runtime.close(target)
    expect(closed).toMatchObject([
      { execution: EXECUTION, stuck: null },
      { execution: EXECUTION, stuck: 'halted 3 times at call-2 on invalid' },
    ])
  })
})
