import type {
  RecoveryTask,
  ScopeReleaseDisposition,
  ScopeReleasePort,
  ScopeReleaseReadback,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import type { Current } from './dependencies.ts'
import type { SessionRef } from './scheduling.ts'
import { LATER, type TaskKind, type TaskStep } from './task-drive.ts'

type Task = Extract<RecoveryTask, { kind: 'scope-release' }>

/** The scope is swept only after every producer the archive stops has answered: they stop their own work. */
export const archiveAnswered = (snapshot: WorkSnapshot, task: Task): boolean =>
  !snapshot.controls.some(
    control =>
      control.operation === task.archive &&
      (control.pending.length > 0 || (control.pendingUnassociatedWaiting?.length ?? 0) > 0),
  )

const sameDispositions = (
  a: readonly ScopeReleaseDisposition[],
  b: readonly ScopeReleaseDisposition[],
): boolean => [...a].sort().join() === [...b].sort().join()

/** The release tasks of an archive: a readback is recorded only when it differs from the last one. */
export function scopeReleaseTasks(
  input: Readonly<{
    release: Current<ScopeReleasePort>
    notAuthorized(session: SessionRef, task: Task): void
  }>,
): TaskKind {
  const read = async (
    session: SessionRef,
    task: Task,
  ): Promise<ScopeReleaseReadback | undefined> => {
    const port = input.release.current()
    if (port === null) return undefined
    return port
      .release({ ...session, task: task.archive, scope: task.scope })
      .catch(() => undefined)
  }

  const step = async (session: SessionRef, task: Task): Promise<TaskStep> => {
    const readback = await read(session, task)
    if (readback === undefined) return LATER
    const { dispositions, source } = readback
    const released = dispositions.length > 0 && dispositions.every(item => item === 'released')
    if (!released && sameDispositions(dispositions, task.last)) return LATER
    if (dispositions.includes('not-authorized')) input.notAuthorized(session, task)
    return {
      kind: 'record',
      fact: {
        kind: 'scope-release',
        archive: task.archive,
        scope: task.scope,
        dispositions,
        source,
      },
      open: !released,
    }
  }

  return (session, snapshot) =>
    snapshot.tasks
      .filter(
        (task): task is Task => task.kind === 'scope-release' && archiveAnswered(snapshot, task),
      )
      .map(task => ({ key: 'scope-release', step: () => step(session, task) }))
}
