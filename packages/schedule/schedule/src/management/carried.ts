import {
  definitionCarrying,
  newSessionOf,
  type ScheduleCallContext,
  type ScheduleDefinition,
  type ScheduleOwner,
  type ScheduleWork,
} from '@omne-harness/schedule-contract'
import { managementValueEqual } from './references.ts'
import type { ManagementRequest } from './types.ts'

/** These marks, each as text, brought to what a session carries now: those it carries as they are there, and those it does not as they were kept. */
export type ReadScheduleSessionMarks = (
  owner: ScheduleOwner,
  sessionRef: string,
  kept: readonly string[],
) => Promise<readonly string[] | 'unknown'>

type Work = ScheduleWork | null
const workOf = (definition: ScheduleDefinition | null): Work =>
  definition?.purpose.kind === 'execution' ? definition.purpose.work : null

const placeOf = (work: Work) => {
  const session = newSessionOf(work)
  return session === null ? null : [session.workspace, session.drbRef ?? null]
}

/** What the new session of some work takes along: what an agent arranges, all its own session carries as it does now, and what else was kept before; what anyone else does, what was kept before as long as it works in the same place. */
export async function marksFor(
  read: ReadScheduleSessionMarks,
  { actor, owner, originatingSessionRef: own }: ScheduleCallContext,
  work: Work,
  before: Work,
): Promise<readonly string[] | 'unknown'> {
  if (newSessionOf(work) === null) return []
  const kept = newSessionOf(before)?.carried ?? []
  if (actor.kind !== 'agent')
    return managementValueEqual(placeOf(work), placeOf(before)) ? kept : []
  if (own === null) return kept
  return read(owner, own, kept).catch(() => 'unknown' as const)
}

/** The request as it is kept: the work it writes carries the marks that go with it, whatever its caller wrote. */
export async function requestCarrying(
  read: ReadScheduleSessionMarks,
  context: ScheduleCallContext,
  request: ManagementRequest,
  current: ScheduleDefinition | null,
): Promise<ManagementRequest | 'unknown'> {
  const before = workOf(current)
  const carrying = async (definition: ScheduleDefinition): Promise<ScheduleDefinition | null> => {
    const marks = await marksFor(read, context, workOf(definition), before)
    return marks === 'unknown' ? null : definitionCarrying(definition, marks)
  }
  if (request.kind === 'create') {
    const definition = await carrying(request.input.definition)
    if (definition === null) return 'unknown'
    return { ...request, input: { ...request.input, definition } }
  }
  const { input } = request
  switch (input.action) {
    case 'replace': {
      const successor = await carrying(input.successor)
      return successor === null ? 'unknown' : { ...request, input: { ...input, successor } }
    }
    case 'reviseDraft': {
      const definition = await carrying(input.definition)
      return definition === null ? 'unknown' : { ...request, input: { ...input, definition } }
    }
    case 'update': {
      if (input.patch.kind !== 'executionText') return request
      const carried = await marksFor(read, context, before, before)
      if (carried === 'unknown') return carried
      return { ...request, input: { ...input, patch: { ...input.patch, carried: [...carried] } } }
    }
    default:
      return request
  }
}
