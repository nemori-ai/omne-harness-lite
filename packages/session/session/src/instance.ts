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
import { createPausing, type Pausing } from './pause.ts'
import { createResolution } from './resolution.ts'
import { createRecovery } from './recover.ts'
import { createScan, type MaintenanceHandle } from './scan.ts'
import {
  createScheduling,
  type GoesElsewhere,
  type Scheduling,
  type SessionRef,
  type TenantId,
} from './scheduling.ts'
import { withdrawForwarded } from './forwarded-calls.ts'
import { forwardedCallTasks, scopeReleaseTasks } from './scope-release.ts'
import { createTaskDrive, type TaskDrive } from './task-drive.ts'

export type { MaintenanceHandle } from './scan.ts'

export type SessionInstanceOptions = Readonly<{
  measure?: SessionMeasure
  diagnose?: SessionDiagnose
  relay?: CascadeRelay<unknown>
  goesElsewhere?: GoesElsewhere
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
  takeUp(ref: SessionRef): void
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

/** The drives a commit can wake: an interrupt of the advance, or a trigger of one of the drives. */
type Wake = 'interrupt' | 'controls' | 'tasks' | 'advance'

/** Which commands wake which drive, in the order they are woken: the advance is interrupted first, triggered last. */
const COMMAND_WAKES: readonly (readonly [ReadonlySet<MutationName>, Wake])[] = [
  [new Set(['cancelRun', 'control', 'interrupt', 'finishRun']), 'interrupt'],
  [new Set(['cancelRun', 'stopCall', 'control', 'interrupt']), 'controls'],
  [new Set(['control', 'considerAutoArchive']), 'tasks'],
  [WAKES_ADVANCE, 'advance'],
]

/** Which committed entries wake which drive; whether the advance goes on is judged apart, by what it interrupted.
 *  A scope release waits for its archive to reach every producer, which a control progress commits. */
const ENTRY_WAKES: readonly (readonly [
  ReadonlySet<string>,
  Exclude<Wake, 'interrupt' | 'advance'>,
])[] = [
  [new Set(['control.requested', 'control.progress']), 'controls'],
  [new Set(['control.requested', 'control.progress', 'session.archived']), 'tasks'],
]

const EVENTS_READ_THROUGH = 'history.annotated'

const CALLERS: readonly SessionCallerClass[] = ['intake', 'coordinator', 'maintainer', 'reader']

function cachedFaces<P>(
  made: (caller: SessionCallerClass) => SessionFacesWithDirectory<P>,
): (caller: SessionCallerClass) => SessionFacesWithDirectory<P> {
  const facesOf = new Map(CALLERS.map(caller => [caller, made(caller)] as const))
  return caller => facesOf.get(caller) ?? made(caller)
}

type CallerWork<P> = Pick<SessionWork<P>, 'reloadSession' | 'compactSession' | 'pauseRun'>

function withCallerWork<P>(
  faces: SessionFacesWithDirectory<P>,
  caller: SessionCallerClass,
  { reloadSession, compactSession, pauseRun }: CallerWork<P>,
): SessionFacesWithDirectory<P> {
  if (caller === 'intake')
    return { ...faces, work: Object.freeze({ ...faces.work, reloadSession, compactSession }) }
  if (caller === 'coordinator')
    return { ...faces, work: Object.freeze({ ...faces.work, pauseRun }) }
  return faces
}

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
  const { callControl: control, callStates: states } = dependencies
  const withdrawn: Parameters<typeof forwardedCallTasks>[0] = (session, task) =>
    withdrawForwarded({ control, states }, session, task)
  return createTaskDrive({
    ...input,
    kinds: [
      cascadeTasks({ scheduling, maintainer, relay }),
      forwardedCallTasks(withdrawn),
      scopeReleaseTasks({
        release: dependencies.scopeRelease,
        withdrawn,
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
  const wakes: Readonly<Record<Wake, (ref: SessionRef) => void>> = {
    interrupt: ref => void advance?.interrupt(ref),
    controls: ref => controls?.trigger(ref),
    tasks: ref => tasks?.trigger(ref),
    advance: ref => advance?.trigger(ref),
  }
  const handle = createCommandHandler({
    dependencies,
    policy,
    lifecycle,
    measurer,
    committed: command => {
      const ref = { tenant: command.input.tenant, session: command.input.session }
      for (const [kinds, wake] of COMMAND_WAKES) if (kinds.has(command.kind)) wakes[wake](ref)
    },
  })
  let reloading: ReturnType<typeof createReload<P>> | undefined
  const reload: SessionWork<P>['reloadSession'] = value =>
    reloading === undefined
      ? Promise.resolve(fail(unavailable(OWNERS.session, 'the session is not wired yet')))
      : reloading(value)
  const compactSession = createCompacting({ reads, handle })
  let paused: Pausing<P> | undefined
  const pauseRun: SessionWork<P>['pauseRun'] = value =>
    paused?.pauseRun(value) ?? Promise.resolve(fail(unavailable(OWNERS.session, 'not wired yet')))
  const made = (caller: SessionCallerClass): SessionFacesWithDirectory<P> =>
    withCallerWork(createFaces({ caller, handle, reads, dependencies }), caller, {
      reloadSession: reload,
      compactSession,
      pauseRun,
    })
  const facesFor = cachedFaces(made)
  const faces = { coordinator: facesFor('coordinator'), maintainer: facesFor('maintainer') }
  const scheduling = createScheduling(dependencies, lifecycle, options.goesElsewhere)
  const resolution = createResolution({
    lifecycle,
    policy,
    scheduling,
    maintainer: faces.maintainer,
  })
  const known = createKnownHandovers()
  paused = createPausing({
    scheduling,
    coordinator: faces.coordinator,
    ended: ref => advance?.trigger(ref),
  })
  const recovery = createRecovery({
    dependencies,
    lifecycle,
    policy,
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
      const ref = { tenant: notice.tenant, session: notice.session }
      const control = notice.kinds.some(
        kind => kind === 'control.requested' || kind === 'control.progress',
      )
      const isOver = notice.kinds.includes('run.terminal')
      if (isOver) recovery.counts.over(ref)
      const interrupted = (control || isOver) && wired.interrupt(ref)
      if (!interrupted && notice.kinds.includes(EVENTS_READ_THROUGH)) wired.seatMoved(ref)
      for (const [kinds, wake] of ENTRY_WAKES)
        if (notice.kinds.some(kind => kinds.has(kind))) wakes[wake](ref)
      if (interrupted || notice.kinds.some(kind => ADVANCE_KINDS.has(kind))) wired.trigger(ref)
    },
    changed: () => undefined,
    maintain: tenant => scan.maintain(tenant),
    takeUp: ref => scan.takeUp(ref),
    close: async () => {
      scan.stopAll()
      await lifecycle.close()
    },
  })
}
