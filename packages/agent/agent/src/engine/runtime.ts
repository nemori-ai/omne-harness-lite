import { randomInt } from 'node:crypto'
import type { ContentBlock } from '@omne-harness/content-block'
import {
  foldLoopRecord,
  type AgentExecutionHandle,
  type AgentExecutionId,
  type AgentRuntime,
  type Failure,
  type OriginalInputAcceptance,
  type Reply,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { accessGuard } from '../access.ts'
import type { AgentDependencies, AgentRuntimeOptions } from '../construction.ts'
import {
  acceptanceOf,
  nextInitialHandoff,
  nonEmpty,
  rejectedInput,
} from '../loop/initial-admission.ts'
import { submitAccepting, type Ended } from '../submit.ts'
import { LoopDrive, type LoopEngineDependencies } from './drive.ts'

export type LoopInvoke<P> = Parameters<AgentRuntime<P>['invoke']>[0] & Readonly<{ loop: string }>

/** The runtime of the loop engine: an execution it opens is driven by the loop the session chose. */
export type LoopRuntime<P> = Readonly<{
  invoke(input: LoopInvoke<P>): Reply<AgentExecutionHandle<P>>
  /** Whether some execution of this runtime is being driven now. */
  running(): boolean
}>

export type LoopRuntimeDependencies<P, B extends ContentBlock> = LoopEngineDependencies<P, B> &
  Pick<AgentDependencies<P, B>, 'access'>

const foreign: Failure = {
  kind: 'invalid',
  field: 'execution',
  reason: 'not the execution of this handle',
}

export function createLoopRuntime<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  options: AgentRuntimeOptions,
  onEnd: (execution: AgentExecutionId, failure: Failure | null) => void,
): LoopRuntime<P> {
  const { binding } = options
  const guard = accessGuard<P>(binding.tenant, deps.access)
  const drives = new Map<AgentExecutionId, LoopDrive<P, B>>()

  const ended: Ended<P> = async at => {
    const read = await deps.loops.journal.loadLoop(at)
    if ('failure' in read) return read
    const folded = foldLoopRecord(read.ok.entries)
    return succeed(!('ok' in folded) || folded.ok.state.kind !== 'open')
  }

  function handleOf(execution: AgentExecutionId, drive: LoopDrive<P, B>): AgentExecutionHandle<P> {
    const target = { kind: 'execution' as const, execution }
    return {
      execution,
      input: {
        async submit(input) {
          const passed = await guard(input, 'submit', target)
          if ('failure' in passed) return passed
          if (input.execution !== execution) return fail(foreign)
          const answer = await submitAccepting(deps, input, ended)
          if ('ok' in answer) drive.poke()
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
  async function originalsOf(
    input: LoopInvoke<P>,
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
        runtime: runtimeOf(input),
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

  const runtimeOf = (input: LoopInvoke<P>) => ({
    instance: binding.instance,
    scope: binding.scope,
    definition: binding.definition,
    grant: input.grant,
  })

  return {
    async invoke(input) {
      const passed = await guard(input, 'invoke', { kind: 'instance', instance: binding.instance })
      if ('failure' in passed) return passed
      const { execution, operation, loop, principal, tenant } = input
      const running = drives.get(execution)
      if (running !== undefined) return succeed(handleOf(execution, running))
      const resolved = await deps.loops.definitions.resolve({ principal, tenant, name: loop })
      if ('failure' in resolved) return resolved
      const originals = await originalsOf(input)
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
        source: resolved.ok.definition.source,
      })
      drives.set(execution, drive)
      const controller = new AbortController()
      void drive.run(controller.signal).then(
        failure => {
          drives.delete(execution)
          onEnd(execution, failure)
        },
        (error: unknown) => {
          drives.delete(execution)
          onEnd(execution, { kind: 'unavailable', owner: 'loop-engine', diagnostic: String(error) })
        },
      )
      return succeed(handleOf(execution, drive))
    },
    running: () => drives.size > 0,
  }
}
