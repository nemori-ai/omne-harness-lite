import { randomInt } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  foldLoopRecord,
  type Access,
  type Adoption,
  type AgentExecutionHandle,
  type AgentExecutionId,
  type AgentHandle,
  type AgentInstanceId,
  type DurableEvidence,
  type AgentRuntime,
  type AgentRuntimeControl,
  type AgentState,
  type Authority,
  type LoopDefinition,
  type NestedActionAdmission,
  type Failure,
  type LoopFailure,
  type LoopJournalOpen,
  type OriginalInputAcceptance,
  type Reply,
  type ResolvedLoop,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { accessGuard, type AccessGuard } from '../access.ts'
import { maxLoopCallsOf, maxWakeTransitionsOf } from '../configuration.ts'
import { canonical } from '../canonical.ts'
import type { AgentDependencies, AgentRuntimeOptions } from '../construction.ts'
import { acceptanceOf, nextInitialHandoff, nonEmpty, rejectedInput } from '../initial-admission.ts'
import { createAgentMeasurer, type AgentMeasure, type AgentMeasurer } from '../measure.ts'
import { nestedInbox } from '../nested-inbox.ts'
import { withdrawRegistration } from '../registration.ts'
import { creationRefusal } from '../creation.ts'
import { submitAccepting, type Ended } from '../submit.ts'
import { resolveLoop } from '../official-loop/index.ts'
import { releaseWaits } from './control-steps.ts'
import { LoopDrive, type LoopEngineDependencies } from './drive.ts'
import { RuntimeSlot, type Attempt } from './slot.ts'

export type LoopInvoke<P> = Parameters<AgentRuntime<P>['invoke']>[0] & Readonly<{ loop: string }>

/** The runtime of the loop engine: an execution it opens is driven by the loop the session chose. */
export type LoopRuntime<P> = AgentRuntimeControl<P> &
  Readonly<{
    nested: NestedActionAdmission<P>
    observation: AgentHandle<P>
    invoke(input: LoopInvoke<P>): Reply<AgentExecutionHandle<P>>
    resume(input: Parameters<AgentRuntime<P>['resume']>[0]): Reply<AgentExecutionHandle<P>>
    /** Idle; reserved while an opening it submitted has an unknown commit; occupied by the execution it drives. */
    state(): AgentState
  }>

export type LoopRuntimeDependencies<P, B extends ContentBlock> = LoopEngineDependencies<P, B> &
  Pick<AgentDependencies<P, B>, 'access' | 'registration'>

export type LoopRuntimeReports = Readonly<{
  stopped(execution: AgentExecutionId, failure: Failure | null, calls: number): void
  endedFailed(execution: AgentExecutionId, failure: LoopFailure): void
  waiting(execution: AgentExecutionId, failure: Unavailable, calls: number): void
  measure?: AgentMeasure
}>

type Unavailable = Extract<Failure, { kind: 'unavailable' }>

const foreign: Failure = {
  kind: 'invalid',
  field: 'execution',
  reason: 'not the execution of this handle',
}

type InvocationRuntime = Readonly<{
  instance: AgentInstanceId
  scope: DurableEvidence
  definition: Adoption
  grant: DurableEvidence | null
}>

type Kept<P, B extends ContentBlock> = Readonly<{
  deps: LoopRuntimeDependencies<P, B>
  guard: AccessGuard<P>
  ended: Ended<P>
}>

function handleOf<P, B extends ContentBlock>(
  { deps, guard, ended }: Kept<P, B>,
  execution: AgentExecutionId,
  driven: () => LoopDrive<P, B> | undefined,
): AgentExecutionHandle<P> {
  const target = { kind: 'execution' as const, execution }
  return {
    execution,
    input: {
      async submit(input) {
        const passed = await guard(input, 'submit', target)
        if ('failure' in passed) return passed
        if (input.execution !== execution) return fail(foreign)
        const answer = await submitAccepting(deps, input, ended)
        if (!('ok' in answer)) return answer
        const released =
          input.value.priority === 'urgent' ? await releaseWaits(deps, input, answer.ok) : answer
        driven()?.poke()
        return released
      },
    },
    control: {
      async control(input) {
        const passed = await guard(input, 'control', target)
        if ('failure' in passed) return passed
        return fail({ kind: 'unsupported' })
      },
    },
    output: {
      async read(input) {
        const passed = await guard(input, 'read', target)
        if ('failure' in passed) return passed
        return input.execution === execution ? deps.journal.output.read(input) : fail(foreign)
      },
      async *events(input) {
        const passed = await guard(input, 'events', target)
        if ('failure' in passed) return yield passed
        if (input.execution !== execution) return yield fail(foreign)
        yield* deps.journal.output.events(input)
      },
      async acknowledge(input) {
        const passed = await guard(input, 'acknowledge', target)
        if ('failure' in passed) return passed
        return fail({ kind: 'unsupported' })
      },
    },
  }
}

const endedReason = ({ kind }: Failure) =>
  kind === 'denied' || kind === 'invalid' ? ('denied' as const) : ('unavailable' as const)

// Every initial input passes message admission before the execution opens with them.
type Opening<P> = Readonly<{ request: LoopJournalOpen<P>; loop: ResolvedLoop; asked: string }>

const askedOf = <P>({ execution, initial, grant, loop }: LoopInvoke<P>): string =>
  canonical({ execution, initial, grant, loop })

async function openingOf<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  input: LoopInvoke<P>,
  runtime: InvocationRuntime,
): Reply<Opening<P>> {
  const { execution, operation, loop, principal, tenant } = input
  const resolved = await resolveLoop(deps.loops.definitions, { principal, tenant, name: loop })
  if ('failure' in resolved) return resolved
  const originals = await originalsOf(deps, input, runtime)
  if ('failure' in originals) return originals
  const now = await deps.clock.now()
  if ('failure' in now) return now
  const adoption = {
    name: loop,
    version: resolved.ok.version,
    startedAt: Date.parse(now.ok),
    seed: randomInt(0, 2 ** 32 - 1),
  }
  const request = {
    principal,
    tenant,
    execution,
    operation,
    originals: originals.ok,
    runtime,
    adoption,
  }
  return succeed({ request, loop: resolved.ok, asked: askedOf(input) })
}

async function originalsOf<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  input: LoopInvoke<P>,
  runtime: InvocationRuntime,
): Promise<Outcome<readonly [OriginalInputAcceptance, ...OriginalInputAcceptance[]], Failure>> {
  const { execution, operation, initial, principal, tenant } = input
  const originals: OriginalInputAcceptance[] = []
  for (let at = 0; ; at += 1) {
    const next = nextInitialHandoff(execution, operation, initial, at)
    if ('failure' in next) return next
    if (next.ok === null) break
    const request = next.ok
    const prepared = await deps.handoff.prepare({
      principal,
      tenant,
      kind: 'invoke',
      request,
      runtime,
    })
    if ('failure' in prepared) return prepared
    const { decision } = prepared.ok
    if (decision.kind === 'rejected') return fail(rejectedInput(request, decision))
    originals.push(acceptanceOf(request, prepared.ok))
  }
  const listed = nonEmpty(originals)
  return listed === null
    ? fail({ kind: 'invalid', field: 'initial', reason: 'no initial input' })
    : succeed(listed)
}

function drivesOf<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  { binding, configuration }: AgentRuntimeOptions,
  reports: LoopRuntimeReports,
  measurer: AgentMeasurer,
  inbox: ReturnType<typeof nestedInbox>,
) {
  return (
    access: Access<P>,
    execution: AgentExecutionId,
    authority: Authority,
    { definition }: Readonly<{ definition: LoopDefinition }>,
  ) =>
    new LoopDrive(deps, {
      access,
      execution,
      authority,
      scope: binding.scope,
      definition: binding.definition,
      jointCommits: configuration.jointCommits,
      loop: definition,
      backoffMs: configuration.denialBackoffMs,
      callLimit: maxLoopCallsOf(configuration),
      transitionLimit: maxWakeTransitionsOf(configuration),
      compactionProvider: configuration.compactionProvider,
      delaysMs: configuration.reconciliationDelaysMs,
      toolConcurrency: configuration.toolConcurrency,
      nested: () => inbox.pending(execution),
      endedFailed: failure => reports.endedFailed(execution, failure),
      waiting: (failure, calls) => reports.waiting(execution, failure, calls),
      measurer,
    })
}

type DriveOf<P, B extends ContentBlock> = ReturnType<typeof drivesOf<P, B>>

// Unavailable leaves an opening already unknown still unknown; a first one it did not commit.
async function attemptOpen<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  driveOf: DriveOf<P, B>,
  input: LoopInvoke<P>,
  runtime: InvocationRuntime,
  known: Opening<P> | null,
): Promise<Attempt<LoopDrive<P, B>, Opening<P>>> {
  const pending = known === null ? await openingOf(deps, input, runtime) : succeed(known)
  if ('failure' in pending) return { kind: 'not-taken', failure: pending.failure }
  const { request, loop } = pending.ok
  const opened = await deps.loops.journal.openLoop(request)
  if ('failure' in opened) {
    const { failure } = opened
    const unknown =
      failure.kind === 'commit-unknown' || (failure.kind === 'unavailable' && known !== null)
    return unknown
      ? { kind: 'unknown', opening: pending.ok, failure }
      : { kind: 'not-taken', failure }
  }
  const { principal, tenant, execution } = request
  const drive = driveOf({ principal, tenant }, execution, opened.ok.authority, loop)
  return { kind: 'driven', drive }
}

// A receiver that throws changes no outcome and leaves no rejection behind (Agent SPEC 183, 189).
function heard(reports: LoopRuntimeReports): LoopRuntimeReports {
  const quiet =
    <A extends unknown[]>(report: (...args: A) => void) =>
    (...args: A) => {
      try {
        report(...args)
      } catch {}
    }
  return {
    ...reports,
    stopped: quiet(reports.stopped),
    endedFailed: quiet(reports.endedFailed),
    waiting: quiet(reports.waiting),
  }
}

export function createLoopRuntime<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  options: AgentRuntimeOptions,
  given: LoopRuntimeReports,
): Outcome<LoopRuntime<P>, Failure> {
  const reports = heard(given)
  const refusal = creationRefusal(deps, options)
  if (refusal !== undefined) return fail(refusal)
  const { binding } = options
  const guard = accessGuard<P>(binding.tenant, deps.access)
  const { instance } = binding
  const measurer = createAgentMeasurer(reports.measure, binding.tenant)
  const refused = (answer: Outcome<unknown, Failure>) => 'failure' in answer
  const slot = new RuntimeSlot<LoopDrive<P, B>, Opening<P>>(
    instance,
    (execution, drive, failure) => {
      inbox.stopped(execution)
      reports.stopped(execution, failure, drive.reached)
    },
  )
  const inbox = nestedInbox(
    execution => slot.driveOf(execution) !== undefined,
    execution => slot.driveOf(execution)?.poke(),
  )
  const driveOf = drivesOf(deps, options, reports, measurer, inbox)

  const ended: Ended<P> = async at => {
    const read = await deps.loops.journal.loadLoop(at)
    if ('failure' in read) return read
    const folded = foldLoopRecord(read.ok.entries)
    return succeed(!('ok' in folded) || folded.ok.state.kind !== 'open')
  }

  const handle = (execution: AgentExecutionId): AgentExecutionHandle<P> =>
    handleOf({ deps, guard, ended }, execution, () => slot.driveOf(execution))
  const answered =
    (execution: AgentExecutionId) =>
    (outcome: Outcome<null, Failure>): Outcome<AgentExecutionHandle<P>, Failure> =>
      'failure' in outcome ? outcome : succeed(handle(execution))

  const runtimeOf = (input: LoopInvoke<P>): InvocationRuntime => ({
    instance,
    scope: binding.scope,
    definition: binding.definition,
    grant: input.grant,
  })

  return succeed({
    async invoke(input) {
      const passed = await guard(input, 'invoke', { kind: 'instance', instance })
      if ('failure' in passed) return passed
      const { execution, operation } = input
      const admitted = { execution, operation, asked: askedOf(input) }
      const row = slot.row(admitted)
      switch (row.kind) {
        case 'refused':
          return fail(row.failure)
        case 'recognised':
          return succeed(handle(execution))
        case 'join':
          return answered(execution)(await row.outcome)
        case 'retry':
        case 'admit': {
          const known = row.kind === 'retry' ? row.opening : null
          const attempt = () => attemptOpen(deps, driveOf, input, runtimeOf(input), known)
          const taken = () => slot.admit(admitted, attempt)
          return measurer.segment(
            'accept',
            execution,
            async () => answered(execution)(await taken()),
            refused,
          )
        }
      }
    },
    async resume(input) {
      const { execution, operation } = input
      const passed = await guard(input, 'resume', { kind: 'execution', execution })
      if ('failure' in passed) return passed
      const taken = () => slot.resume(execution, operation, () => takeUp(input))
      return measurer.segment(
        'accept',
        execution,
        async () => answered(execution)(await taken()),
        refused,
      )
    },
    quiesce: input => {
      const { principal, tenant, operation, reason } = input
      return slot.quiesce(
        () => guard(input, 'quiesce', { kind: 'instance', instance }),
        operation,
        reason,
        () => withdrawRegistration(deps.registration, { principal, tenant, operation, reason }),
      )
    },
    async handOver(input) {
      const { execution, operation, reason } = input
      const passed = await guard(input, 'detach', { kind: 'execution', execution })
      if ('failure' in passed) return passed
      return slot.handOver(execution, { operation, reason })
    },
    nested: inbox.guarded(input =>
      guard(input, 'submit', { kind: 'execution', execution: input.execution }),
    ),
    observation: {
      instance,
      async *observe(input) {
        const passed = await guard(input, 'observe', { kind: 'instance', instance })
        if ('failure' in passed) return yield { kind: 'ended', reason: endedReason(passed.failure) }
        yield* slot.observe(input.signal)
      },
    },
    state: () => slot.state(),
  })

  async function takeUp(
    input: Parameters<LoopRuntime<P>['resume']>[0],
  ): Promise<Attempt<LoopDrive<P, B>, Opening<P>>> {
    const { execution, operation, principal, tenant, grant, recovery } = input
    const read = await deps.loops.journal.loadLoop({ principal, tenant, execution })
    if ('failure' in read) return { kind: 'not-taken', failure: read.failure }
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded)) {
      const reason = `the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`
      return { kind: 'not-taken', failure: { kind: 'invalid', field: 'execution', reason } }
    }
    const { name, version } = folded.ok.adoption
    const resolved = await resolveLoop(deps.loops.definitions, { principal, tenant, name })
    if ('failure' in resolved) return { kind: 'not-taken', failure: resolved.failure }
    const attached = await deps.journal.attach({
      principal,
      tenant,
      execution,
      operation,
      instance,
      grant,
      recovery,
      takeover: null,
    })
    if ('failure' in attached) return { kind: 'not-taken', failure: attached.failure }
    const drive = driveOf({ principal, tenant }, execution, attached.ok.authority, resolved.ok)
    if (resolved.ok.version !== version) {
      const gone = `the adopted loop ${name} version ${version} is no longer held (now ${resolved.ok.version})`
      const halted = await drive.halt('rejected', gone)
      if (typeof halted === 'object') return { kind: 'not-taken', failure: halted.failure }
    }
    return { kind: 'driven', drive }
  }
}
