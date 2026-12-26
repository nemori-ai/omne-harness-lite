import type { SessionId } from './identity.ts'
import { ownLine } from './line.ts'
import { validTodoId, validTodoText } from './todos.ts'
import type { Relation, SessionCreation, WorkSnapshot } from './values.ts'

export const CONTINUITY_HANDOFF_PURPOSE = 'continuity-handoff'

const before = (relation: Extract<Relation, { kind: 'handoff' }>): readonly SessionId[] =>
  relation.chain ?? [relation.origin]

/** The line of a session up to itself: the sessions its work came through by continuity handoffs, the first one first. */
export function segmentsTo({
  session,
  line,
  relation,
}: Pick<WorkSnapshot, 'session' | 'line' | 'relation'>): readonly SessionId[] {
  if (line === undefined || relation?.kind !== 'handoff') return [session]
  const chain = before(relation)
  return [...chain.slice(chain.findIndex(item => ownLine(item) === line)), session]
}

/** Whether a session came from `origin` by continuity handoffs, however many. */
export const continuesFrom = (
  snapshot: Parameters<typeof segmentsTo>[0],
  origin: SessionId,
): boolean => segmentsTo(snapshot).slice(0, -1).includes(origin)

type Problem = Readonly<{ field: string; reason: string }> | null
const problem = (field: string, reason: string): Problem => ({
  field: `creation.${field}`,
  reason,
})

function todosProblem(todos: NonNullable<SessionCreation['todos']>): Problem {
  if (todos.some(({ id, text }) => !validTodoId(id) || !validTodoText(text)))
    return problem('todos', 'an item without its identity or its text')
  return new Set(todos.map(todo => todo.id)).size === todos.length
    ? null
    : problem('todos', 'the same item twice')
}

const ALONG = ['todos', 'todosLeft', 'pinned', 'children'] as const

/** A line, and what comes along with it, are given only to a session that takes work over by continuity handoff. */
export function continuationProblem(creation: SessionCreation): Problem {
  const { line, purpose, relation, todos } = creation
  if (line === undefined) {
    const along = ALONG.find(field => creation[field] !== undefined)
    return along === undefined ? null : problem(along, 'nothing comes along without a line')
  }
  if (purpose !== CONTINUITY_HANDOFF_PURPOSE || relation?.kind !== 'handoff')
    return problem('line', 'only a continuity handoff goes on with a line')
  if (!before(relation).some(session => ownLine(session) === line))
    return problem('line', 'not the line of a session it comes from')
  return todos === undefined ? null : todosProblem(todos)
}

/** One answer of the continuity read; no chain and no evidence, so it tells nothing else about a session. */
export type SessionContinuity = Readonly<{ kind: 'continues' | 'not' | 'unavailable' }>

/** Whether `session` of the tenant continues `origin`; the three answers are session 「别的领域调会话」. */
export type SessionContinuitySource = Readonly<{
  read(
    input: Readonly<{ tenant: string; origin: string; session: string }>,
  ): Promise<SessionContinuity>
}>
