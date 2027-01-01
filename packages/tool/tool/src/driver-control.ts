import type { ContentBlock } from '@omne-harness/content-block'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  decodeToolOperationId,
  type ControlRecord,
  type ToolFailure,
} from '@omne-harness/tool-contract'
import type {
  CallAccess,
  ToolRecovery,
  ToolTask,
  WriteContext,
} from '@omne-harness/tool-contract/provider'
import type { ToolDependencies } from './construction.ts'
import { digestOf, sameFactValue } from './evidence.ts'

import { matchEnvironmentAdoption } from './environment-adoption.ts'
import { controlFinished, standingEnd } from './ledger-control-ends.ts'

function progressOperation(kind: 'control' | 'release', identity: unknown) {
  const operation = decodeToolOperationId(`${kind}-progress:${digestOf(identity)}`)
  if ('failure' in operation) throw new Error('invalid internal progress identity')
  return operation.ok
}

const unavailable = (dependency: string) =>
  fail<ToolFailure>({
    kind: 'unavailable',
    dependency,
    diagnostic: `${dependency} progress remains unconfirmed`,
  })

export function createControlDriver<P, B extends ContentBlock, E>({
  commands,
  bindings,
  environments,
  controls,
}: Pick<ToolDependencies<P, B, E>, 'commands' | 'bindings' | 'environments' | 'controls'>) {
  /** The segment ended by suspending, so nothing is left to stop: an end that still stands ends the call itself. */
  const endSuspended = async (
    context: WriteContext & Readonly<{ principal: P }>,
    standing: ControlRecord,
  ): Promise<Outcome<void, ToolFailure>> => {
    if (controls === undefined) return unavailable('control-subjects')
    if (standing.progress.kind === 'pending') {
      const { principal, tenant, call } = context
      const { operation: control, source } = standing
      const qualified = await controls.prepareDispatch({ principal, tenant, call, control, source })
      if ('failure' in qualified) return qualified
      if (controlFinished(qualified.ok.progress)) return succeed(undefined)
    }
    const operation = decodeToolOperationId(`${standing.operation}/suspended`)
    if ('failure' in operation)
      return fail({ kind: 'invalid', field: 'operation', reason: operation.failure.reason })
    const ended = await controls.endSuspended({
      ...context,
      operation: operation.ok,
      control: standing.operation,
    })
    return 'failure' in ended ? ended : succeed(undefined)
  }

  const stop = async (
    access: CallAccess<P>,
    recovery: ToolRecovery,
    task: Extract<ToolTask, { kind: 'stop' }>,
  ): Promise<Outcome<void, ToolFailure>> => {
    const original = recovery.controls.find(item => item.operation === task.control.operation)
    if (original === undefined || !sameFactValue(recovery.start, task.control.start))
      return fail({ kind: 'invalid', field: 'control', reason: 'not-original-execution' })
    if (controlFinished(original.progress)) return succeed(undefined)
    try {
      const binding = await bindings.recover({ ...access, start: task.control.start })
      if ('failure' in binding) return binding
      let progress = await binding.ok.inspectControl(task.control)
      if ('failure' in progress) return progress
      if (progress.ok.kind === 'pending' && original.progress.kind !== 'pending')
        return unavailable('tool-control')
      if (progress.ok.kind === 'pending' && original.progress.kind === 'pending') {
        if (controls === undefined) return unavailable('control-subjects')
        const qualified = await controls.prepareDispatch({
          ...access,
          control: original.operation,
          source: original.source,
        })
        if ('failure' in qualified) return qualified
        if (controlFinished(qualified.ok.progress)) return succeed(undefined)
        if (qualified.ok.progress.kind !== 'pending') return unavailable('tool-control')
        progress = await binding.ok.stop(task.control)
      }
      if ('failure' in progress) return progress
      if (!sameFactValue(progress.ok, original.progress)) {
        const saved = await commands.recordControl({
          ...access,
          operation: progressOperation('control', {
            control: task.control,
            progress: progress.ok,
          }),
          control: original.operation,
          source: original.source,
          progress: progress.ok,
        })
        if ('failure' in saved) return saved
      }
      return progress.ok.kind === 'pending' ||
        progress.ok.kind === 'unknown' ||
        progress.ok.kind === 'accepted'
        ? unavailable('tool-control')
        : succeed(undefined)
    } catch {
      return unavailable('tool-control')
    }
  }

  const release = async (
    access: CallAccess<P>,
    task: Extract<ToolTask, { kind: 'release' }>,
  ): Promise<Outcome<void, ToolFailure>> => {
    const adopted = matchEnvironmentAdoption(environments, task.release.adoption)
    if ('failure' in adopted) return adopted
    try {
      let progress = await environments.inspectRelease({ ...access, release: task.release })
      if ('failure' in progress) return progress
      if (progress.ok.kind === 'pending')
        progress = await environments.release({ ...access, release: task.release })
      if ('failure' in progress) return progress
      const saved = await commands.recordRelease({
        ...access,
        operation: progressOperation('release', { release: task.release, progress: progress.ok }),
        release: task.release,
        outcome: progress.ok,
      })
      if ('failure' in saved) return saved
      return progress.ok.kind === 'released'
        ? succeed(undefined)
        : unavailable('environment-release')
    } catch {
      return unavailable('environment-release')
    }
  }

  type Duty = Readonly<{ key: string; run(): Promise<Outcome<void, ToolFailure>> }>

  /** What a call owes its controls and environments now: an end that outlived a suspension comes before anything the wait asks for. */
  function duties(
    context: Omit<WriteContext, 'operation' | 'expected'> & Readonly<{ principal: P }>,
    recovery: ToolRecovery,
  ): readonly Duty[] {
    const { state } = recovery
    const owed: Duty[] = []
    const standing = state.phase === 'suspended' ? standingEnd(recovery.controls) : undefined
    if (standing !== undefined)
      owed.push({
        key: `end:${standing.operation}`,
        run: () =>
          endSuspended(
            { ...context, operation: recovery.admission, expected: state.revision },
            standing,
          ),
      })
    const running = !['starting', 'suspended'].includes(state.execution.kind)
    for (const task of recovery.tasks) {
      if (task.state === 'blocked') continue
      const key = `${task.kind}:${task.operation}`
      if (task.kind === 'stop' && running)
        owed.push({ key, run: () => stop(context, recovery, task) })
      if (task.kind === 'release') owed.push({ key, run: () => release(context, task) })
    }
    return owed
  }

  return { duties }
}
