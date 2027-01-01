import {
  type AgentRuntimeOptions,
  type LoopEnginePorts,
  type AgentMeasure,
  type LoopRuntime,
  type LoopRuntimeReports,
} from '@omne-harness/agent'
import type {
  AgentExecutionId,
  AgentExecutionControl,
  AgentHandle,
  AgentRuntime,
  AgentRuntimeControl,
  NestedActionAdmission,
  AgentState,
  ExecutionControl,
  Failure,
  LoopChoice,
  LoopSelection,
} from '@omne-harness/agent-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { failureText } from './failure-text.ts'
import type { HaltLedger } from './halt-ledger.ts'

// What the engine opens with: a loop by name, a graph handed in with the session by its digest, or the default.
function chosenLoop(choice: LoopChoice): string | Readonly<{ digest: string }> | null {
  switch (choice.kind) {
    case 'none':
      return null
    case 'named':
      return choice.name
    case 'graph':
      return { digest: choice.digest }
  }
}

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

const ENGINE_CONTROLS: ReadonlySet<ExecutionControl['kind']> = new Set([
  'cancel',
  'background-tool',
  'interrupt-tool',
  'interrupt-model',
  'withdraw-tool',
])

/** The engine takes every control but a suspend (Agent SPEC「不支持的控制」): a suspend is answered before the Journal accepts it. */
export function withEngineControls(
  current: AgentExecutionControl<unknown>,
): AgentExecutionControl<unknown> {
  return {
    control: request =>
      ENGINE_CONTROLS.has(request.command.kind)
        ? current.control(request)
        : Promise.resolve(fail({ kind: 'unsupported' })),
  }
}

export type EngineHost = Readonly<{ halts: HaltLedger; measure?: AgentMeasure }>

const wordsOf = (failure: Failure): Readonly<{ said?: string }> =>
  failure.kind === 'invalid' && failure.field === 'extensions' ? { said: failure.reason } : {}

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
    stopped(execution, failure, calls, closing) {
      if (failure !== null) {
        const step = `call-${calls}`
        halts.record(execution, { step, failure: failure.kind, closing, ...wordsOf(failure) })
        host.failed(execution, `failure=${failure.kind}`)
        host.warn(
          `agent run stopped on a failure: ${where(execution)} step=${step} ` +
            `failure=${failure.kind} diagnostic=${failureText(failure)}`,
        )
      }
      settle()
    },
    endedFailed(execution, failure) {
      halts.forget(execution)
      const detail =
        failure.kind === 'node-failed'
          ? ` category=${failure.category} kind=${failure.failureKind} node=${failure.node ?? '-'}`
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
          `owner=${owner} diagnostic=${diagnostic}`,
      )
    },
  }
}

export type RoutedRuntime = Readonly<{
  runtime: AgentRuntime<unknown>
  observation: AgentHandle<unknown>
  control: AgentRuntimeControl<unknown>
  nested: NestedActionAdmission<unknown>
}>

/** Every execution runs on the engine the factory made: an invoke goes to the loop the session chose, `default` when none; a resume goes to it unless the execution stopped the limit of times. */
export async function withLoops(
  make: (reports: LoopRuntimeReports) => Promise<Outcome<LoopRuntime<unknown>, Failure>>,
  binding: Pick<AgentRuntimeOptions['binding'], 'instance' | 'tenant'>,
  loops: Pick<HostLoops, 'selection'>,
  host: RoutingHold,
  engineHost: EngineHost,
): Promise<Outcome<RoutedRuntime, Failure>> {
  const created = await make(engineReports(binding, host, engineHost, () => settle()))
  if ('failure' in created) return created
  const engine = created.ok
  // While the choice is read or a loop execution runs, the instance is not idle: no reclaim.
  let routing = 0
  let reported = JSON.stringify({ kind: 'idle', instance: binding.instance })
  function settle() {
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
  return succeed({
    observation: engine.observation,
    nested: engine.nested,
    control: { quiesce: input => engine.quiesce(input), handOver: input => engine.handOver(input) },
    runtime: {
      instance: binding.instance,
      close: input =>
        held(() =>
          engine.close({ ...input, stuck: engineHost.halts.stuckClosing(input.execution) }),
        ),
      async resume(input) {
        const { execution } = input
        const refused = engineHost.halts.refusal(execution)
        if (refused === null) return held(() => engine.resume(input))
        host.warn(`agent run is not resumed: execution=${execution} ${refused.reason}`)
        return fail(refused)
      },
      async invoke(input) {
        const { principal, tenant, execution } = input
        const choice = await held(() => loops.selection.read({ principal, tenant, execution }))
        if ('failure' in choice) return choice
        return held(() => engine.invoke({ ...input, loop: chosenLoop(choice.ok) }))
      },
    },
  })
}
