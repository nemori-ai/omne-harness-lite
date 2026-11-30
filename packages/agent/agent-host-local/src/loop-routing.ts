import {
  OFFICIAL_LOOP,
  createLoopRuntime,
  type AgentDependencies,
  type AgentProvider,
  type AgentRuntimeOptions,
  type LoopEnginePorts,
  type AgentMeasure,
  type LoopRuntimeReports,
} from '@omne-harness/agent'
import type {
  AgentExecutionId,
  AgentExecutionControl,
  AgentState,
  ExecutionControl,
  LoopSelection,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail } from '@omne-harness/operation-result'
import { failureText } from './failure-text.ts'
import type { HaltLedger } from './halt-ledger.ts'

export type HostLoops = LoopEnginePorts<unknown> & Readonly<{ selection: LoopSelection<unknown> }>

/** How the host keeps an instance it routes for: not idle while an invoke or a loop drive is under way. */
export type RoutingHold = Readonly<{
  hold(): void
  release(): void
  /** The state the instance reports: the execution a loop drive holds here, else idle. */
  report(state: AgentState): void
  warn(line: string): void
  failed(execution: AgentExecutionId, why: string): void
}>

export function routingHold<
  E extends { reported: AgentState; readonly failedRuns: Map<string, string> },
>(
  entry: E,
  keep: Readonly<{ arm(entry: E): void; disarm(entry: E): void; warn(line: string): void }>,
): RoutingHold {
  return {
    hold: () => keep.disarm(entry),
    release: () => keep.arm(entry),
    report: state => {
      entry.reported = state
    },
    warn: keep.warn,
    failed: (execution, why) => {
      entry.failedRuns.set(execution, why)
    },
  }
}

type LoopAt = Parameters<HostLoops['journal']['loadLoop']>[0]

/** A control the host cannot advance on a checkpoint is done when the execution keeps a loop record: its engine reads controls off the record. */
export async function heldByLoop<F>(
  loops: HostLoops,
  { principal, tenant, execution }: LoopAt,
  failure: Readonly<{ failure: F }>,
): Promise<Readonly<{ ok: undefined }> | Readonly<{ failure: F }>> {
  return 'ok' in (await loops.journal.loadLoop({ principal, tenant, execution }))
    ? { ok: undefined }
    : failure
}

const LOOP_CONTROLS: ReadonlySet<ExecutionControl['kind']> = new Set([
  'cancel',
  'background-tool',
  'interrupt-tool',
  'interrupt-model',
  'withdraw-tool',
])

/** A control a loop execution does not take is answered before the Journal accepts it. */
export function withLoopControls(
  loops: HostLoops,
  current: AgentExecutionControl<unknown>,
): AgentExecutionControl<unknown> {
  return {
    async control(request) {
      if (LOOP_CONTROLS.has(request.command.kind)) return current.control(request)
      const { principal, tenant, execution } = request
      const kept = await loops.journal.loadLoop({ principal, tenant, execution })
      return 'ok' in kept ? fail({ kind: 'unsupported' }) : current.control(request)
    },
  }
}

const LOOP_NODE = 'loop'

export type EngineHost = Readonly<{ halts: HaltLedger; measure?: AgentMeasure }>

export function engineReports(
  binding: Pick<AgentRuntimeOptions['binding'], 'instance' | 'tenant'>,
  host: Pick<RoutingHold, 'warn' | 'failed'>,
  { halts, measure }: EngineHost,
  settle: () => void,
): LoopRuntimeReports {
  const named = tenantCodec.encode(binding.tenant)
  const where = (execution: AgentExecutionId) =>
    `tenant=${named.ok ? named.value : 'unknown'} instance=${binding.instance} execution=${execution}`
  return {
    ...(measure === undefined ? {} : { measure }),
    stopped(execution, failure, calls) {
      if (failure !== null) {
        const step = `call-${calls}`
        halts.record(execution, { step, node: LOOP_NODE, failure: failure.kind })
        host.failed(execution, `node=${LOOP_NODE} failure=${failure.kind}`)
        host.warn(
          `agent run stopped on a failure: ${where(execution)} step=${step} node=${LOOP_NODE} ` +
            `failure=${failure.kind} diagnostic=${failureText(failure)}`,
        )
      }
      settle()
    },
    endedFailed(execution, failure) {
      halts.forget(execution)
      const detail =
        failure.kind === 'node-failed'
          ? ` category=${failure.category}`
          : failure.kind === 'no-reply'
            ? ` fault=${failure.fault?.cause ?? 'none'}`
            : ''
      host.warn(
        `agent run ended with a failure: ${where(execution)} failure=${failure.kind}${detail} ` +
          `diagnostic=${failure.diagnostic}`,
      )
    },
    waiting(execution, { owner, diagnostic }, calls) {
      host.warn(
        `agent run waits for a dependency: ${where(execution)} step=call-${calls} ` +
          `node=${LOOP_NODE} owner=${owner} diagnostic=${diagnostic}`,
      )
    },
  }
}

/** The one place executions split: an invoke goes to the loop the session chose, `default` when none; a resume goes to the loop its record keeps, else to the current loop. */
export function withLoops(
  current: AgentProvider<unknown>,
  dependencies: AgentDependencies<unknown, ContentBlock>,
  options: AgentRuntimeOptions,
  loops: HostLoops,
  host: RoutingHold,
  engineHost: EngineHost,
): AgentProvider<unknown> {
  // While the choice is read or a loop execution runs, the instance is not idle: no reclaim.
  let routing = 0
  let reported = JSON.stringify({ kind: 'idle', instance: current.runtime.instance })
  const settle = () => {
    const state = engine.state()
    const now = JSON.stringify(state)
    if (now !== reported) {
      host.report(state)
      reported = now
    }
    if (routing === 0 && state.kind === 'idle') host.release()
  }
  async function held<T>(work: () => Promise<T>): Promise<T> {
    routing += 1
    host.hold()
    try {
      return await work()
    } finally {
      routing -= 1
      settle()
    }
  }
  const created = createLoopRuntime(
    { ...dependencies, loops },
    options,
    engineReports(options.binding, host, engineHost, settle),
  )
  if ('failure' in created)
    throw new TypeError(
      `the loop engine refused what the current runtime was created under: ${created.failure.kind}`,
    )
  const engine = created.ok
  const { runtime, control, nested } = current
  return {
    ...current,
    observation: engine.observation,
    nested: {
      async admit(input) {
        const { principal, tenant, execution } = input
        const kept = await loops.journal.loadLoop({ principal, tenant, execution })
        return 'ok' in kept ? engine.nested.admit(input) : nested.admit(input)
      },
    },
    control: {
      async quiesce(input) {
        const handed = await engine.quiesce(input)
        return 'ok' in handed && handed.ok.kind === 'drained' ? control.quiesce(input) : handed
      },
      async handOver(input) {
        const { principal, tenant, execution } = input
        const kept = await loops.journal.loadLoop({ principal, tenant, execution })
        return 'ok' in kept ? engine.handOver(input) : control.handOver(input)
      },
    },
    runtime: {
      instance: runtime.instance,
      async resume(input) {
        const { principal, tenant, execution } = input
        const kept = await held(() => loops.journal.loadLoop({ principal, tenant, execution }))
        if (!('ok' in kept)) return runtime.resume(input)
        const refused = engineHost.halts.refusal(execution)
        if (refused === null) return held(() => engine.resume(input))
        host.warn(`agent run is not resumed: execution=${execution} ${refused.reason}`)
        return fail(refused)
      },
      async invoke(input) {
        const { principal, tenant, execution } = input
        const choice = await held(() => loops.selection.read({ principal, tenant, execution }))
        if ('failure' in choice) return choice
        const loop = choice.ok.kind === 'named' ? choice.ok.name : OFFICIAL_LOOP.name
        return held(() => engine.invoke({ ...input, loop }))
      },
    },
  }
}
