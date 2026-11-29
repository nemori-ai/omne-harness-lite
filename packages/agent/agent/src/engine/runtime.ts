import { randomInt } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  foldLoopRecord,
  type Adoption,
  type AgentExecutionHandle,
  type AgentExecutionId,
  type AgentInstanceId,
  type DurableEvidence,
  type AgentRuntime,
  type AgentRuntimeControl,
  type NestedActionAdmission,
  type ExecutionAttachmentId,
  type Failure,
  type OriginalInputAcceptance,
  type Reply,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { accessGuard, type AccessGuard } from '../access.ts'
import type { AgentDependencies, AgentRuntimeOptions } from '../construction.ts'
import {
  acceptanceOf,
  nextInitialHandoff,
  nonEmpty,
  rejectedInput,
} from '../loop/initial-admission.ts'
import { nestedInbox } from '../nested-inbox.ts'
import { submitAccepting, type Ended } from '../submit.ts'
import { resolveLoop } from '../official-loop/index.ts'
import { LoopDrive, type LoopEngineDependencies } from './drive.ts'
import { drainingRefusal, runtimeControl, type Drain } from './runtime-control.ts'

export type LoopInvoke<P> = Parameters<AgentRuntime<P>['invoke']>[0] & Readonly<{ loop: string }>

/** The runtime of the loop engine: an execution it opens is driven by the loop the session chose. */
export type LoopRuntime<P> = AgentRuntimeControl<P> &
  Readonly<{
    /** The admission a program asks under an action of an execution this runtime drives. */
    nested: NestedActionAdmission<P>
    invoke(input: LoopInvoke<P>): Reply<AgentExecutionHandle<P>>
    /** A new live drive of an execution whose last one is gone: it attaches and goes on from the record. */
    resume(input: Parameters<AgentRuntime<P>['resume']>[0]): Reply<AgentExecutionHandle<P>>
    /** The execution this runtime drives now and the attachment its drive holds, if any. */
    held(): Readonly<{
      execution: AgentExecutionId
      executionAttachment: ExecutionAttachmentId
    }> | null
  }>

export type LoopRuntimeDependencies<P, B extends ContentBlock> = LoopEngineDependencies<P, B> &
  Pick<AgentDependencies<P, B>, 'access'>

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

export function createLoopRuntime<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  options: AgentRuntimeOptions,
  onEnd: (execution: AgentExecutionId, failure: Failure | null) => void,
): LoopRuntime<P> {
  const { binding } = options
  const guard = accessGuard<P>(binding.tenant, deps.access)
  const drives = new Map<
    AgentExecutionId,
    Readonly<{ drive: LoopDrive<P, B>; stop: AbortController }>
  >()
  const drain: Drain = { on: false }
  const inbox = nestedInbox(
    execution => drives.has(execution),
    execution => drives.get(execution)?.drive.poke(),
  )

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
      onEnd(execution, failure)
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
      const { execution, operation, loop, principal, tenant } = input
      const running = drives.get(execution)
      if (running !== undefined)
        return succeed(handleOf({ deps, guard, ended }, execution, running.drive))
      const resolved = await resolveLoop(deps.loops.definitions, { principal, tenant, name: loop })
      if ('failure' in resolved) return resolved
      const originals = await originalsOf(deps, input, runtimeOf(input))
      if ('failure' in originals) return originals
      const now = await deps.clock.now()
      if ('failure' in now) return now
      const opened = await deps.loops.journal.openLoop({
        principal,
        tenant,
        execution,
        operation,
        originals: originals.ok,
        runtime: runtimeOf(input),
        adoption: {
          name: loop,
          version: resolved.ok.version,
          startedAt: Date.parse(now.ok),
          seed: randomInt(0, 2 ** 32 - 1),
        },
      })
      if ('failure' in opened) return opened
      const drive = new LoopDrive(deps, {
        access: { principal, tenant },
        execution,
        authority: opened.ok.authority,
        scope: binding.scope,
        loop: resolved.ok.definition,
        backoffMs: options.configuration.denialBackoffMs,
        compactionProvider: options.configuration.compactionProvider,
        nested: () => inbox.pending(execution),
      })
      return succeed(started(execution, drive))
    },
    async resume(input) {
      const { execution, operation, principal, tenant, grant, recovery } = input
      const passed = await guard(input, 'resume', { kind: 'execution', execution })
      if ('failure' in passed) return passed
      if (drain.on) return fail(drainingRefusal('resume'))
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
      if (!('ok' in folded))
        throw new TypeError(`the loop record breaks ${folded.failure.rule} at ${folded.failure.at}`)
      const { name, version } = folded.ok.adoption
      const resolved = await resolveLoop(deps.loops.definitions, { principal, tenant, name })
      if ('failure' in resolved) return resolved
      const drive = new LoopDrive(deps, {
        access: { principal, tenant },
        execution,
        authority: attached.ok.authority,
        scope: binding.scope,
        loop: resolved.ok.definition,
        backoffMs: options.configuration.denialBackoffMs,
        compactionProvider: options.configuration.compactionProvider,
        nested: () => inbox.pending(execution),
      })
      if (resolved.ok.version !== version) {
        const gone = `the adopted loop ${name} version ${version} is no longer held (now ${resolved.ok.version})`
        const halted = await drive.halt('rejected', gone)
        if (typeof halted === 'object') return fail(halted.failure)
      }
      return succeed(started(execution, drive))
    },
    ...runtimeControl(guard, binding.instance, drives, drain),
    nested: inbox.guarded(input =>
      guard(input, 'submit', { kind: 'execution', execution: input.execution }),
    ),
    held: () => {
      const [driven] = drives.values()
      if (driven === undefined) return null
      const { execution, executionAttachment } = driven.drive.authority
      return { execution, executionAttachment }
    },
  }
}
