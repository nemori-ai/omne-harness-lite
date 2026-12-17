import type {
  MutationName,
  Reply,
  SessionCallerClass,
  SessionWork,
  SessionId,
  SessionRevision,
  DurableEvidence,
  SessionFaces,
} from '@omne-harness/session-contract'
import { createAdvance, type Advance } from './advance.ts'
import { cascadeTasks, type CascadeRelay } from './cascade.ts'
import { ADVANCE_KINDS, createCommandHandler } from './command.ts'
import { createControlPropagation, type ControlPropagation } from './control.ts'
import { checkStartConditions, type SessionDependencies } from './dependencies.ts'
import type { SessionDiagnose } from './diagnostics.ts'
import { createFaces, type SessionFacesWithDirectory } from './faces.ts'
import { createKnownHandovers } from './known-handovers.ts'
import { Lifecycle } from './lifecycle.ts'
import { createSessionMeasurer, type SessionMeasure } from './measure.ts'
import {
  checkSessionConfiguration,
  type SchedulingPolicy,
  type SessionConfiguration,
} from './policy.ts'
import { createReads } from './reads.ts'
import { createReload } from './reload.ts'
import { createCompacting } from './compacting.ts'
import { OWNERS, unavailable } from './failures.ts'
import { fail } from '@omne-harness/operation-result'
import { createResolution } from './resolution.ts'
import { createRecovery } from './recover.ts'
import { createScan, type MaintenanceHandle } from './scan.ts'
import { createScheduling, type Scheduling, type TenantId } from './scheduling.ts'
import { scopeReleaseTasks } from './scope-release.ts'
import { createTaskDrive, type TaskDrive } from './task-drive.ts'

export type { MaintenanceHandle } from './scan.ts'

export type SessionInstanceOptions = Readonly<{
  measure?: SessionMeasure
  diagnose?: SessionDiagnose
  relay?: CascadeRelay<unknown>
}>

export type SessionInstance<P> = Readonly<{
  facesFor(caller: SessionCallerClass): SessionFacesWithDirectory<P>
  committed(
    notice: Readonly<{
      tenant: TenantId
      session: SessionId
      revision: SessionRevision
      source: DurableEvidence
      kinds: readonly string[]
    }>,
  ): void
  changed(
    notice: Readonly<{
      tenant: TenantId
      scope: string
      counters: Readonly<Record<string, string>>
    }>,
  ): void
  maintain(tenant: TenantId): Reply<MaintenanceHandle>
  close(): Promise<void>
}>

const WAKES_ADVANCE: ReadonlySet<MutationName> = new Set([
  'accept',
  'finishRun',
  'receive',
  'control',
  'cancelRun',
  'retryRun',
  'requestCompaction',
  'startCompaction',
  'interrupt',
  'completeInitialization',
])

/** The commands whose commit can archive a session and so save cascade and scope-release tasks. */
const ARCHIVES: ReadonlySet<MutationName> = new Set(['control', 'considerAutoArchive'])

const CALLERS: readonly SessionCallerClass[] = ['intake', 'coordinator', 'maintainer', 'reader']

/** The drive of the tasks an archive saves: the cascade to its children and the release of its scope. */
function createArchiveTasks<P>(
  input: Readonly<{
    dependencies: SessionDependencies<P>
    lifecycle: Lifecycle
    policy: SchedulingPolicy
    scheduling: Scheduling<P>
    maintainer: SessionFaces<P>
    relay: CascadeRelay<P> | undefined
  }>,
): TaskDrive {
  const { dependencies, lifecycle, scheduling, maintainer, relay } = input
  return createTaskDrive({
    ...input,
    kinds: [
      cascadeTasks({ scheduling, maintainer, relay }),
      scopeReleaseTasks({
        release: dependencies.scopeRelease,
        notAuthorized: (ref, task) =>
          lifecycle.diagnose({
            owner: 'C2',
            step: 'release',
            tenant: ref.tenant,
            session: ref.session,
            run: null,
            reason: 'not-authorized',
            detail: task.scope,
          }),
      }),
    ],
  })
}

export function createSessionInstance<P>(
  dependencies: SessionDependencies<P>,
  configuration: SessionConfiguration,
  options: SessionInstanceOptions = {},
): SessionInstance<P> {
  checkStartConditions(dependencies)
  const { policy } = checkSessionConfiguration(configuration)
  const lifecycle = new Lifecycle(options.diagnose)
  const measurer = createSessionMeasurer(options.measure)
  const reads = createReads(dependencies, lifecycle, measurer)
  // Bound below; the handler calls it only after a commit, never during construction.
  let advance: Advance | null = null
  let controls: ControlPropagation | null = null
  let tasks: TaskDrive | null = null
  const handle = createCommandHandler({
    dependencies,
    policy,
    lifecycle,
    measurer,
    committed: command => {
      if (['cancelRun', 'control', 'interrupt', 'finishRun'].includes(command.kind))
        advance?.interrupt({ tenant: command.input.tenant, session: command.input.session })
      if (['cancelRun', 'stopCall', 'control', 'interrupt'].includes(command.kind))
        controls?.trigger({ tenant: command.input.tenant, session: command.input.session })
      if (ARCHIVES.has(command.kind))
        tasks?.trigger({ tenant: command.input.tenant, session: command.input.session })
      if (WAKES_ADVANCE.has(command.kind))
        advance?.trigger({ tenant: command.input.tenant, session: command.input.session })
    },
  })
  let reloading: ReturnType<typeof createReload<P>> | undefined
  const reload: SessionWork<P>['reloadSession'] = value =>
    reloading === undefined
      ? Promise.resolve(fail(unavailable(OWNERS.session, 'the session is not wired yet')))
      : reloading(value)
  const compactSession = createCompacting({ reads, handle })
  const withReload = (faces: SessionFacesWithDirectory<P>, caller: SessionCallerClass) =>
    caller === 'intake'
      ? { ...faces, work: Object.freeze({ ...faces.work, reloadSession: reload, compactSession }) }
      : faces
  const made = (caller: SessionCallerClass): SessionFacesWithDirectory<P> =>
    withReload(createFaces({ caller, handle, reads, dependencies }), caller)
  const facesOf = new Map<SessionCallerClass, SessionFacesWithDirectory<P>>(
    CALLERS.map(caller => [caller, made(caller)]),
  )
  const facesFor = (caller: SessionCallerClass): SessionFacesWithDirectory<P> =>
    facesOf.get(caller) ?? made(caller)
  const faces = { coordinator: facesFor('coordinator'), maintainer: facesFor('maintainer') }
  const scheduling = createScheduling(dependencies, lifecycle)
  const resolution = createResolution({
    lifecycle,
    policy,
    scheduling,
    maintainer: faces.maintainer,
  })
  const known = createKnownHandovers()
  const recovery = createRecovery({
    dependencies,
    lifecycle,
    scheduling,
    coordinator: faces.coordinator,
    known,
    closeRefused: async (ref, held, refusal) => advance?.closeRefused(ref, held, refusal),
  })
  reloading = createReload({
    dependencies,
    scheduling,
    reads,
    handle,
    coordinator: faces.coordinator,
    recovery,
  })
  const wired = createAdvance({
    dependencies,
    lifecycle,
    policy,
    scheduling,
    resolution,
    faces,
    known,
    recover: recovery.trigger,
  })
  advance = wired
  controls = createControlPropagation({
    dependencies,
    lifecycle,
    policy,
    scheduling,
    coordinator: faces.coordinator,
  })
  const controlPropagation = controls
  const taskDrive = createArchiveTasks({
    dependencies,
    lifecycle,
    policy,
    scheduling,
    maintainer: faces.maintainer,
    relay: options.relay as CascadeRelay<P> | undefined,
  })
  tasks = taskDrive
  const scan = createScan({
    lifecycle,
    policy,
    scheduling,
    principals: dependencies.principals,
    maintainer: faces.maintainer,
    advance: wired,
    resolution,
    controls: controlPropagation,
    recovery,
    tasks: taskDrive,
  })

  return Object.freeze({
    facesFor,
    committed: notice => {
      if (lifecycle.closed) return
      const control = notice.kinds.some(
        kind => kind === 'control.requested' || kind === 'control.progress',
      )
      const interrupted =
        (control || notice.kinds.includes('run.terminal')) &&
        wired.interrupt({ tenant: notice.tenant, session: notice.session })
      if (control) controlPropagation.trigger({ tenant: notice.tenant, session: notice.session })
      // A release waits for its archive to reach every producer, which a control progress commits.
      if (control || notice.kinds.includes('session.archived'))
        taskDrive.trigger({ tenant: notice.tenant, session: notice.session })
      if (interrupted || notice.kinds.some(kind => ADVANCE_KINDS.has(kind)))
        wired.trigger({ tenant: notice.tenant, session: notice.session })
    },
    changed: () => undefined,
    maintain: tenant => scan.maintain(tenant),
    close: async () => {
      scan.stopAll()
      await lifecycle.close()
    },
  })
}
