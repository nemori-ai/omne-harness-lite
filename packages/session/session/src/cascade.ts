import type { RecoveryTask, SessionFaces, SessionFailure } from '@omne-harness/session-contract'
import { type Scheduling, type SessionRef } from './scheduling.ts'
import { LATER, type TaskKind, type TaskStep } from './task-drive.ts'

type Control<P> = SessionFaces<P>['work']['control']

/** Where another instance writes a child's log, its answer to the control of a cascade; undefined: the control is made here. */
export type CascadeRelay<P> = Readonly<{
  control(input: Parameters<Control<P>>[0]): Promise<Awaited<ReturnType<Control<P>>> | undefined>
}>
type Task = Extract<RecoveryTask, { kind: 'cascade' }>

/** A child that says no for good. Every other failure says nothing of the archive: the same drive is made again. */
const REFUSALS: ReadonlySet<SessionFailure['kind']> = new Set(['denied', 'invalid', 'not-found'])

/** The cascade tasks an archived session saved: each child is archived under the identity its task fixes. */
export function cascadeTasks<P>(
  input: Readonly<{
    scheduling: Scheduling<P>
    maintainer: SessionFaces<P>
    relay?: CascadeRelay<P> | undefined
  }>,
): TaskKind {
  const { scheduling, maintainer, relay } = input

  const refused = (task: Task, failure: SessionFailure): TaskStep =>
    REFUSALS.has(failure.kind)
      ? {
          kind: 'record',
          fact: {
            kind: 'cascade',
            child: task.child,
            childOperation: task.childOperation,
            source: task.basis,
            refusal: { reason: failure.kind },
          },
          open: false,
        }
      : LATER

  /** The child is asked under the identity of the task, then read: only a child read as archived counts as archived. */
  const ask = async (parent: SessionRef, task: Task): Promise<TaskStep> => {
    const child = { tenant: parent.tenant, session: task.child }
    const principal = await scheduling.principal('maintainer', child)
    if ('failure' in principal) return refused(task, principal.failure)
    const access = { principal: principal.ok, ...child }
    const control = { ...access, operation: task.childOperation, intent: task.intent }
    const asked = (await relay?.control(control)) ?? (await maintainer.work.control(control))
    const now = await maintainer.work.readWork(access)
    if ('ok' in now && now.ok.lifecycle === 'archived')
      return {
        kind: 'record',
        fact: {
          kind: 'cascade',
          child: task.child,
          childOperation: task.childOperation,
          source: now.ok.source,
        },
        open: false,
      }
    return 'failure' in asked ? refused(task, asked.failure) : LATER
  }

  return (parent, snapshot) =>
    snapshot.tasks
      .filter((task): task is Task => task.kind === 'cascade' && task.state !== 'denied')
      .map(task => ({ key: `cascade\u0000${task.childOperation}`, step: () => ask(parent, task) }))
}
