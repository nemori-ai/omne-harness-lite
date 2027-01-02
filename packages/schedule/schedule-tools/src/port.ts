import { createHash } from 'node:crypto'
import { directoryWrittenIn } from '@omne-harness/schedule-contract'
import type {
  ScheduleCallContext,
  ScheduleCommands,
  ScheduleInstant,
  ScheduleJobs,
  ScheduleQueries,
  ScheduleSessionDefaults,
} from '@omne-harness/schedule-contract'
import type { ToolExecutionContext, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

type WorkspaceAt = Exclude<NonNullable<ScheduleSessionDefaults['at']>['workspace'], string | null>

export type ScheduleCallSource = Readonly<{
  tenant: string
  call: string
  commands(): ScheduleCommands | undefined
  queries(): ScheduleQueries | undefined
  context(): Promise<ScheduleCallContext | undefined>
  now(): ScheduleInstant
  /** What a new session takes from the session of this call when the work leaves it out; undefined when it cannot be read now. With the session itself it is what `defaults()` of the faces answers. */
  newSessionDefaults(): Promise<ScheduleSessionDefaults['forNew'] | undefined>
  /** The workspace whose root this directory is: null when the caller has none there, undefined when that cannot be told now. */
  workspaceAt(directory: string): Promise<WorkspaceAt | null | undefined>
}>

export type ScheduleFaces = Readonly<{
  commands: ScheduleCommands
  queries: ScheduleQueries
  context: ScheduleCallContext
  /** What the place of the call fills in for what was written: a definition, or work by itself. */
  defaults(written: unknown): Promise<ScheduleSessionDefaults>
}>

export type ScheduleUnreachable = Readonly<{
  kind: 'unreachable'
  reason: 'unavailable' | 'forbidden'
}>

/** The schedule services bound to one call. Keys derive from the call, not the model: the same step of the same call is the same write. */
export type BoundSchedules = Readonly<{
  faces(): Promise<ScheduleFaces | ScheduleUnreachable>
  operationKey(step: string): string
  now(): ScheduleInstant
}>

const unavailable: ScheduleUnreachable = { kind: 'unreachable', reason: 'unavailable' }

/** Binds a call; a context whose owner is not the call's tenant is refused before any service is asked. */
export function bindSchedules(source: ScheduleCallSource): BoundSchedules {
  const reads = bindScheduleReads(source)
  return {
    async faces() {
      const commands = source.commands()
      if (commands === undefined) return unavailable
      const faces = await reads.faces()
      return 'kind' in faces ? faces : { ...faces, commands }
    },
    operationKey: step => `tool:${digestOf([source.tenant, source.call, step])}`,
    now: () => source.now(),
  }
}

const digestOf = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 48)

export type ScheduleReadSource = Omit<ScheduleCallSource, 'call' | 'commands'>
export type ScheduleReadFaces = Omit<ScheduleFaces, 'commands'>

/** Only the reads, for a person to see what a call would do: no write is reachable through it. */
export type ScheduleReads = Readonly<{
  faces(): Promise<ScheduleReadFaces | ScheduleUnreachable>
  now(): ScheduleInstant
}>

export function bindScheduleReads(source: ScheduleReadSource): ScheduleReads {
  return {
    async faces() {
      const queries = source.queries()
      if (queries === undefined) return unavailable
      let context: ScheduleCallContext | undefined
      try {
        context = await source.context()
      } catch {
        return unavailable
      }
      if (context === undefined) return unavailable
      if (context.owner.kind !== 'tenant' || context.owner.tenantId !== source.tenant)
        return { kind: 'unreachable', reason: 'forbidden' }
      const current = context.originatingSessionRef
      const told = <T>(ask: () => Promise<T>) =>
        Promise.resolve()
          .then(ask)
          .catch(() => undefined)
      const defaults = async (written: unknown) => {
        const forNew = await told(() => source.newSessionDefaults())
        const filling = { current, forNew: forNew ?? null }
        const directory = directoryWrittenIn(written)
        if (directory === null) return filling
        const workspace = await told(() => source.workspaceAt(directory))
        return {
          ...filling,
          at: { directory, workspace: workspace === undefined ? 'unread' : workspace },
        } as const
      }
      return { queries, context, defaults }
    },
    now: () => source.now(),
  }
}

const readers = new WeakMap<AbortSignal, ScheduleReads>()

export function attachScheduleReads(signal: AbortSignal, reads: ScheduleReads): () => void {
  readers.set(signal, reads)
  return () => {
    if (readers.get(signal) === reads) readers.delete(signal)
  }
}

export function scheduleReadsOf(signal: AbortSignal): ScheduleReads | undefined {
  return signal.aborted ? undefined : readers.get(signal)
}

/** Keyed by the call's abort signal: a checkpoint segment gets a narrowed context that keeps it. */
const attachments = new WeakMap<AbortSignal, BoundSchedules>()
export function schedulesOf(
  context: Pick<ToolExecutionContext, 'signal'>,
): BoundSchedules | undefined {
  return attachments.get(context.signal)
}

/** Attach after other context-producing attachments. Finish removes the services before delegation. */
export function attachSchedules(
  scope: ToolExecutionScope,
  schedules: BoundSchedules,
): ToolExecutionScope {
  const context = scope.context
  attachments.set(context.signal, schedules)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits: scope.limits,
    finish(exit) {
      if (finished !== undefined) return finished
      if (attachments.get(context.signal) === schedules) attachments.delete(context.signal)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}

export type JobsCallSource = Omit<ScheduleCallSource, 'commands'> &
  Readonly<{ jobs(): ScheduleJobs | undefined }>
export type JobsFaces = ScheduleReadFaces & Readonly<{ jobs: ScheduleJobs }>

export type BoundJobs = Readonly<{
  faces(): Promise<JobsFaces | ScheduleUnreachable>
  operationKey(step: string): string
}>

export function bindJobs(source: JobsCallSource): BoundJobs {
  const reads = bindScheduleReads(source)
  return {
    async faces() {
      const jobs = source.jobs()
      if (jobs === undefined) return unavailable
      const faces = await reads.faces()
      return 'kind' in faces ? faces : { ...faces, jobs }
    },
    operationKey: step => `tool:${digestOf([source.tenant, source.call, 'Jobs', step])}`,
  }
}

const jobAttachments = new WeakMap<AbortSignal, BoundJobs>()
export function jobsOf(context: Pick<ToolExecutionContext, 'signal'>): BoundJobs | undefined {
  return jobAttachments.get(context.signal)
}

export function attachJobs(scope: ToolExecutionScope, jobs: BoundJobs): ToolExecutionScope {
  const context = scope.context
  jobAttachments.set(context.signal, jobs)
  let finished: ReturnType<ToolExecutionScope['finish']> | undefined
  return {
    context,
    limits: scope.limits,
    finish(exit) {
      if (finished !== undefined) return finished
      if (jobAttachments.get(context.signal) === jobs) jobAttachments.delete(context.signal)
      finished = Promise.resolve().then(() => scope.finish(exit))
      return finished
    },
  }
}
