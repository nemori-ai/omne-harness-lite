import { describe, expect, it } from 'vitest'
import type { AgentDependencies, AgentProvider, AgentRuntimeOptions } from '@omne-harness/agent'
import { createScriptedAccessCheck } from '@omne-harness/agent/testing'
import type {
  AgentExecutionId,
  AgentInstanceId,
  AgentOperationId,
  QuiesceResult,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed } from '@omne-harness/operation-result'
import { createHaltLedger, DEFAULT_HALT_LIMIT, HALT_LEDGER_EXECUTIONS } from '../src/halt-ledger.ts'
import { engineReports, withLoops, type HostLoops } from '../src/loop-routing.ts'
import { caller, scope, tenants } from './host-support.ts'

const INSTANCE = 'agent-instance-routing' as AgentInstanceId
const reason = { owner: 'test', record: 'stop', revision: '1', digest: 'sha256:stop' }

// The host's split over a current provider that answers quiesce for itself, and a loop the session chose.
function routed(
  choice: Readonly<{ kind: 'none' }> | Readonly<{ kind: 'named'; name: string }>,
  kept: 'loop' | 'checkpoint' = 'checkpoint',
) {
  const asked: string[] = []
  const warned: string[] = []
  const current = {
    runtime: {
      instance: INSTANCE,
      invoke: async () => fail({ kind: 'unsupported' }),
      resume: async () => fail({ kind: 'unsupported' }),
    },
    control: {
      quiesce: async () => {
        asked.push('quiesce')
        return succeed<QuiesceResult>({ kind: 'drained', remaining: [], evidence: reason })
      },
      handOver: async () => fail({ kind: 'stale-advance' }),
    },
  } as unknown as AgentProvider<unknown>
  const access = createScriptedAccessCheck<unknown>()
  const dependencies = { access: access.port } as unknown as AgentDependencies<
    unknown,
    ContentBlock
  >
  const options = {
    binding: { instance: INSTANCE, tenant: tenants.a, scope, definition: scope },
    configuration: {},
  } as unknown as AgentRuntimeOptions
  const loops = {
    selection: { read: async () => succeed(choice) },
    journal: {
      loadLoop: async () =>
        kept === 'loop'
          ? succeed({ entries: [] })
          : fail({ kind: 'invalid', field: 'execution', reason: 'none' }),
    },
  } as unknown as HostLoops
  const host = { hold() {}, release() {}, report() {}, warn: (line: string) => warned.push(line) }
  const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
  const provider = withLoops(current, dependencies, options, loops, host, { halts })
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

describe("the host's split of an instance's controls", () => {
  it('quiesces the loop engine, then the current provider; a loop invoke after it meets a draining runtime', async () => {
    const { provider, asked } = routed({ kind: 'named', name: 'script' })
    const quiesced = await provider.control.quiesce({
      ...caller('a'),
      operation: 'quiesce-1' as AgentOperationId,
      reason,
    })
    expect(quiesced).toEqual({ ok: { kind: 'drained', remaining: [], evidence: reason } })
    expect(asked).toEqual(['quiesce'])
    const invoked = await provider.runtime.invoke({
      ...caller('a'),
      execution: 'exec-after-quiesce' as AgentExecutionId,
      operation: 'invoke-1' as AgentOperationId,
      initial: [],
      grant: null,
    } as never)
    expect(invoked).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('draining') },
    })
  })

  it('hands an invoke with no loop chosen to the engine as well: after a quiesce it meets the draining engine', async () => {
    const { provider } = routed({ kind: 'none' })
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
    } as never)
    expect(invoked).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('draining') },
    })
  })
})

describe('what the host does with the reports of the loop engine', () => {
  const binding = { instance: INSTANCE, tenant: tenants.a }

  it('warns once per stop and counts the stops at one step against haltLimit; a failed end forgets them', () => {
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const warned: string[] = []
    let settled = 0
    const reports = engineReports(binding, { warn: line => warned.push(line) }, { halts }, () => {
      settled += 1
    })
    reports.stopped(EXECUTION, null, 2)
    expect(warned).toEqual([])
    for (let stop = 0; stop < DEFAULT_HALT_LIMIT; stop += 1) reports.stopped(EXECUTION, REFUSED, 2)
    expect(settled).toBe(DEFAULT_HALT_LIMIT + 1)
    expect(warned).toHaveLength(DEFAULT_HALT_LIMIT)
    expect(warned[0]).toContain(`instance=${INSTANCE} execution=${EXECUTION} step=call-2 node=loop`)
    expect(warned[0]).toContain('failure=invalid diagnostic=field storage: command_limit')
    expect(halts.refusal(EXECUTION)).toEqual({
      kind: 'invalid',
      field: 'execution',
      reason: 'halted 3 times at call-2, last at loop on invalid',
    })
    reports.endedFailed(EXECUTION, FAULT)
    expect(halts.refusal(EXECUTION)).toBeNull()
    expect(warned.at(-1)).toContain(`agent run ended with a failure: tenant=`)
    expect(warned.at(-1)).toContain(
      `execution=${EXECUTION} failure=node-failed category=exception diagnostic=boom`,
    )
  })

  it('starts the count again when the record moved on between two stops', () => {
    const halts = createHaltLedger({ limit: DEFAULT_HALT_LIMIT, capacity: HALT_LEDGER_EXECUTIONS })
    const reports = engineReports(binding, { warn: () => undefined }, { halts }, () => undefined)
    reports.stopped(EXECUTION, REFUSED, 2)
    reports.stopped(EXECUTION, REFUSED, 2)
    reports.stopped(EXECUTION, REFUSED, 3)
    expect(halts.refusal(EXECUTION)).toBeNull()
  })

  it('refuses the resume of a loop execution that stopped the limit of times, with a warn, and asks no runtime', async () => {
    const { provider, halts, warned, access } = routed({ kind: 'none' }, 'loop')
    for (let stop = 0; stop < DEFAULT_HALT_LIMIT; stop += 1)
      halts.record(EXECUTION, { step: 'call-2', node: 'loop', failure: 'invalid' })
    const reason = 'halted 3 times at call-2, last at loop on invalid'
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
})
