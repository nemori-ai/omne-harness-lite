import { randomInt } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  foldLoopRecord,
  type Access,
  type Adoption,
  type AgentExecutionHandle,
  type AgentExecutionId,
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
import { canonical } from '../canonical.ts'
import type { AgentDependencies, AgentRuntimeOptions } from '../construction.ts'
import {
  acceptanceOf,
  nextInitialHandoff,
  nonEmpty,
  rejectedInput,
} from '../loop/initial-admission.ts'
import { createAgentMeasurer, type AgentMeasure, type AgentMeasurer } from '../measure.ts'
import { nestedInbox } from '../nested-inbox.ts'
import { submitAccepting, type Ended } from '../submit.ts'
import { resolveLoop } from '../official-loop/index.ts'
import { LoopDrive, type LoopEngineDependencies } from './drive.ts'
import { drainingRefusal, runtimeControl, type Drain } from './runtime-control.ts'

export type LoopInvoke<P> = Parameters<AgentRuntime<P>['invoke']>[0] & Readonly<{ loop: string }>

/** The runtime of the loop engine: an execution it opens is driven by the loop the session chose. */
export type LoopRuntime<P> = AgentRuntimeControl<P> &
  Readonly<{
    nested: NestedActionAdmission<P>
    invoke(input: LoopInvoke<P>): Reply<AgentExecutionHandle<P>>
    resume(input: Parameters<AgentRuntime<P>['resume']>[0]): Reply<AgentExecutionHandle<P>>
    /** Idle; reserved while an opening it submitted has an unknown commit; occupied by the execution it drives. */
    state(): AgentState
  }>

export type LoopRuntimeDependencies<P, B extends ContentBlock> = LoopEngineDependencies<P, B> &
  Pick<AgentDependencies<P, B>, 'access'>

export type LoopRuntimeReports = Readonly<{
  stopped(execution: AgentExecutionId, failure: Failure | null, calls: number): void
  endedFailed(execution: AgentExecutionId, failure: LoopFailure): void
  measure?: AgentMeasure
}>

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
  drive: LoopDrive<P, B>,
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
        if (input.value.priority === 'urgent')
          drive.release({ operation: answer.ok.operation, reason: answer.ok.evidence })
        else drive.poke()
        return answer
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
      loop: definition,
      backoffMs: configuration.denialBackoffMs,
      compactionProvider: configuration.compactionProvider,
      delaysMs: configuration.reconciliationDelaysMs,
      nested: () => inbox.pending(execution),
      endedFailed: failure => reports.endedFailed(execution, failure),
      measurer,
    })
}

export function createLoopRuntime<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  options: AgentRuntimeOptions,
  reports: LoopRuntimeReports,
): LoopRuntime<P> {
  const { binding } = options
  const guard = accessGuard<P>(binding.tenant, deps.access)
  const openings = new Map<AgentExecutionId, Opening<P>>()
  const drives = new Map<
    AgentExecutionId,
    Readonly<{ drive: LoopDrive<P, B>; stop: AbortController }>
  >()
  const drain: Drain = { on: false }
  const measurer = createAgentMeasurer(reports.measure, binding.tenant)
  const refused = (answer: Outcome<unknown, Failure>) => 'failure' in answer
  const inbox = nestedInbox(
    execution => drives.has(execution),
    execution => drives.get(execution)?.drive.poke(),
  )
  const driveOf = drivesOf(deps, options, reports, measurer, inbox)

  const ended: Ended<P> = async at => {
    const read = await deps.loops.journal.loadLoop(at)
    if ('failure' in read) return read
    const folded = foldLoopRecord(read.ok.entries)
    return succeed(!('ok' in folded) || folded.ok.state.kind !== 'open')
  }

  function started(execution: AgentExecutionId, drive: LoopDrive<P, B>): AgentExecutionHandle<P> {
    const held = { drive, stop: new AbortController() }
    drives.set(execution, held)
    const stopped = (failure: Failure | null) => {
      if (drives.get(execution) === held) drives.delete(execution)
      inbox.stopped(execution)
      reports.stopped(execution, failure, drive.reached)
    }
    void drive
      .run(held.stop.signal)
      .then(stopped, (error: unknown) =>
        stopped({ kind: 'unavailable', owner: 'loop-engine', diagnostic: String(error) }),
      )
    return handleOf({ deps, guard, ended }, execution, drive)
  }

  const runtimeOf = (input: LoopInvoke<P>): InvocationRuntime => ({
    instance: binding.instance,
    scope: binding.scope,
    definition: binding.definition,
    grant: input.grant,
  })

  return {
    async invoke(input) {
      const passed = await guard(input, 'invoke', { kind: 'instance', instance: binding.instance })
      if ('failure' in passed) return passed
      if (drain.on) return fail(drainingRefusal('invoke'))
      const { execution } = input
      const running = drives.get(execution)
      if (running !== undefined)
        return succeed(handleOf({ deps, guard, ended }, execution, running.drive))
      return measurer.segment('accept', execution, () => open(input), refused)
    },
    async resume(input) {
      const passed = await guard(input, 'resume', { kind: 'execution', execution: input.execution })
      if ('failure' in passed) return passed
      if (drain.on) return fail(drainingRefusal('resume'))
      return measurer.segment('accept', input.execution, () => takeUp(input), refused)
    },
    ...runtimeControl(guard, binding.instance, drives, drain, () => [...openings.keys()]),
    nested: inbox.guarded(input =>
      guard(input, 'submit', { kind: 'execution', execution: input.execution }),
    ),
    state: () => {
      const { instance } = binding
      const [driven] = drives.values()
      if (driven === undefined) return { kind: openings.size === 0 ? 'idle' : 'reserved', instance }
      const { execution, executionAttachment } = driven.drive.authority
      return { kind: 'occupied', instance, execution, executionAttachment }
    },
  }

  async function open(input: LoopInvoke<P>): Reply<AgentExecutionHandle<P>> {
    const known = openings.get(input.execution)
    // An unknown opening is retried only by the operation that submitted it, asking the same.
    if (known !== undefined && known.request.operation !== input.operation)
      return fail({ kind: 'busy' })
    if (known !== undefined && known.asked !== askedOf(input))
      return fail({ kind: 'conflict', operation: input.operation })
    const pending =
      known === undefined ? await openingOf(deps, input, runtimeOf(input)) : succeed(known)
    if ('failure' in pending) return pending
    const { request, loop } = pending.ok
    const opened = await deps.loops.journal.openLoop(request)
    const kind = 'failure' in opened ? opened.failure.kind : null
    // Unavailable leaves an opening already unknown still unknown; a first one it did not commit.
    if (kind === 'commit-unknown' || (kind === 'unavailable' && known !== undefined))
      openings.set(request.execution, pending.ok)
    else openings.delete(request.execution)
    if ('failure' in opened) return opened
    const { principal, tenant, execution } = request
    const drive = driveOf({ principal, tenant }, execution, opened.ok.authority, loop)
    return succeed(started(execution, drive))
  }

  async function takeUp(
    input: Parameters<LoopRuntime<P>['resume']>[0],
  ): Reply<AgentExecutionHandle<P>> {
    const { execution, operation, principal, tenant, grant, recovery } = input
    // Session resumes only what it took back: a drive still here holds an attachment no longer in force.
    drives.get(execution)?.stop.abort()
    const instance = binding.instance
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
    if ('failure' in attached) return attached
    const read = await deps.loops.journal.loadLoop({ principal, tenant, execution })
    if ('failure' in read) return read
    const folded = foldLoopRecord(read.ok.entries)
    if (!('ok' in folded)) {
      const reason = `the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`
      return fail({ kind: 'invalid', field: 'execution', reason })
    }
    const { name, version } = folded.ok.adoption
    const resolved = await resolveLoop(deps.loops.definitions, { principal, tenant, name })
    if ('failure' in resolved) return resolved
    const drive = driveOf({ principal, tenant }, execution, attached.ok.authority, resolved.ok)
    if (resolved.ok.version !== version) {
      const gone = `the adopted loop ${name} version ${version} is no longer held (now ${resolved.ok.version})`
      const halted = await drive.halt('rejected', gone)
      if (typeof halted === 'object') return fail(halted.failure)
    }
    return succeed(started(execution, drive))
  }
}
