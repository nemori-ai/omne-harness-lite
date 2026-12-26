import { lineOfKey, type GoalCaller, type GoalRecord } from '@omne-harness/goal-contract'
import { refused, UNAVAILABLE, type Answer } from './answers.ts'
import type { GoalsDependencies } from './goals.ts'
import { addressOf, headOf, type WorkLine } from './lines-port.ts'
import { ask, type GoalAction } from './ports.ts'

/** From the session a caller names to the line of work its goal is kept under. */
export function createEntrance(deps: Pick<GoalsDependencies, 'authority' | 'lines'>) {
  async function permitted(caller: GoalCaller, session: string, action: GoalAction) {
    const answer = await ask(deps.authority, caller, session, action)
    if (answer === 'unavailable') return UNAVAILABLE
    return answer === 'denied' ? refused({ kind: 'denied' }) : answer
  }

  const lineOf = (tenant: string, session: string): Promise<WorkLine | null> =>
    Promise.resolve()
      .then(() => deps.lines.read(tenant, session))
      .then(read => (read.kind === 'read' ? read.value : null))
      .catch(() => null)
  const workOf = (tenant: string, record: GoalRecord) => lineOf(tenant, lineOfKey(record.session))

  /** The one entrance of an operation: the authority is asked about the session the caller names, and only then its line of work is read. The work of a session that handed on reads its goal from there, and does nothing else to it. */
  async function entered(
    caller: GoalCaller,
    session: string,
    action: GoalAction,
  ): Promise<Readonly<{ work: WorkLine }> | Exclude<Answer<never>, { kind: 'done' }>> {
    const allowed = await permitted(caller, session, action)
    if (typeof allowed === 'object') return allowed
    const work = await lineOf(caller.tenant, session)
    if (work === null) return UNAVAILABLE
    const head = headOf(work)
    return allowed === 'permitted-as-its-work' && action !== 'read' && head !== session
      ? refused({ kind: 'continued', session: head })
      : { work }
  }

  /** The record with its debt addressed: a reminder is first sent to the session the work is in as it is owed. Null: that session cannot be told now. */
  async function addressed(tenant: string, record: GoalRecord): Promise<GoalRecord | null> {
    const { wake } = record
    if (wake === null || wake.to !== undefined) return record
    const work = await workOf(tenant, record)
    return work === null ? null : { ...record, wake: { ...wake, to: addressOf(work) } }
  }

  return { permitted, entered, workOf, addressed }
}
