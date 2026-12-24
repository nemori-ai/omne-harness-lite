import type { z } from 'zod'
import type { ScheduleAgentModesSchema, ScheduleWorkspaceInputSchema } from './work.ts'

/** The carrier of what agent work delivers when nothing else is chosen: the session of the Job, read through the Job. */
export const SESSION_PUBLICATION = 'session'
export const DEFAULT_AGENT_RESULT_POLICY = Object.freeze({
  audience: { kind: 'userDeliverable', target: { kind: 'owner' } },
  publication: { kind: 'provider', providerRef: SESSION_PUBLICATION },
  resultSeriesId: null,
  attention: 'silent',
  archive: { kind: 'none' },
} as const)

/** What a caller's place fills in: the session it is in, and what a new session takes when the work leaves it out. Null: there is none, or it could not be read. `by`: an agent gets no new session that reaches more files than its own. */
export type ScheduleSessionDefaults = Readonly<{
  by: 'person' | 'agent'
  current: string | null
  forNew: Readonly<{
    agentDefinitionRef: string
    modes: z.infer<typeof ScheduleAgentModesSchema>
    workspace: z.infer<typeof ScheduleWorkspaceInputSchema> | null
    /** The DRB the session of the caller selects, in place of a workspace. */
    drbRef?: string
    emptied?: true
  }> | null
}>

type Json = Readonly<Record<string, unknown>>
type Stop = Readonly<{ kind: 'refused'; reason: string }> | Readonly<{ kind: 'basis-unavailable' }>
export type CompletedWork = Readonly<{ kind: 'completed'; work: unknown }> | Stop
export type CompletedDefinition = Readonly<{ kind: 'completed'; definition: unknown }> | Stop

const CURRENT = 'current'
const NAME_ONE = 'name the workspace or the DRB the new session is to work in'
const NOWHERE = `session.workspace: the session of the caller has no workspace attached any more; ${NAME_ONE}`
const WIDER = `session.workspace: null asks for a session that reaches every file, and the session of the caller reaches only what it has attached; ${NAME_ONE}`
const NEW_SESSION = ['agentDefinitionRef', 'modes', 'workspace'] as const
const record = (value: unknown): Json | null =>
  typeof value === 'object' && value !== null ? (value as Json) : null

function placedRef(at: string, ref: unknown, defaults: ScheduleSessionDefaults): unknown {
  if (ref !== CURRENT) return ref
  return (
    defaults.current ?? {
      kind: 'refused',
      reason: `${at}: ${CURRENT} names the session of the caller, and this caller is in none`,
    }
  )
}
const isStop = (value: unknown): value is Stop => record(value)?.['kind'] === 'refused'

function sessionOf(session: Json, defaults: ScheduleSessionDefaults): Json | Stop {
  if (session['mode'] === 'existing') {
    const sessionRef = placedRef('session.sessionRef', session['sessionRef'], defaults)
    return isStop(sessionRef) ? sessionRef : { ...session, sessionRef }
  }
  const unlimited = session['workspace'] === null && !('drbRef' in session)
  const judged = unlimited && defaults.by === 'agent'
  if (!judged && NEW_SESSION.every(name => name in session)) return session
  if (defaults.forNew === null) return { kind: 'basis-unavailable' }
  const { workspace, drbRef, emptied, ...taken } = defaults.forNew
  const limited = workspace !== null || drbRef !== undefined || emptied === true
  if (judged && limited) return { kind: 'refused', reason: WIDER }
  // The resource a session leaves out is the one the caller's session selects; one it writes stands alone.
  if ('drbRef' in session || 'workspace' in session)
    return { ...taken, workspace: null, ...session }
  if (emptied === true) return { kind: 'refused', reason: NOWHERE }
  return { ...taken, workspace, ...(drbRef === undefined ? {} : { drbRef }), ...session }
}

/** Agent work as its caller wrote it, with what the caller's place fills in. It reads raw data before the schema does: what it does not know it leaves as it is. */
export function completeAgentWork(work: unknown, defaults: ScheduleSessionDefaults): CompletedWork {
  const written = record(work)
  const session = written?.['kind'] === 'agent' ? record(written['session']) : null
  const known = session?.['mode'] === 'existing' || session?.['mode'] === 'new'
  if (written === null || session === null || !known) return { kind: 'completed', work }
  const placed = sessionOf(session, defaults)
  if ('kind' in placed && (placed['kind'] === 'refused' || placed['kind'] === 'basis-unavailable'))
    return placed as Stop
  const back = record(written['returnTo'])
  const targetRef =
    back === null ? null : placedRef('returnTo.targetRef', back['targetRef'], defaults)
  if (isStop(targetRef)) return targetRef
  const returnTo = back === null ? written['returnTo'] : { ...back, targetRef }
  const rest = { materials: [], returnTo: null, resultPolicy: DEFAULT_AGENT_RESULT_POLICY }
  const policy = record(written['resultPolicy'])
  const resultPolicy = policy === null ? {} : { resultPolicy: { ...rest.resultPolicy, ...policy } }
  return {
    kind: 'completed',
    work: {
      ...rest,
      ...written,
      ...resultPolicy,
      ...('returnTo' in written ? { returnTo } : {}),
      session: placed,
    },
  }
}

/** A definition with the work its execution carries completed; any other definition as it is. */
export function completeDefinition(
  definition: unknown,
  defaults: ScheduleSessionDefaults,
): CompletedDefinition {
  const written = record(definition)
  const purpose = written === null ? null : record(written['purpose'])
  if (written === null || purpose?.['kind'] !== 'execution')
    return { kind: 'completed', definition }
  const work = completeAgentWork(purpose['work'], defaults)
  if (work.kind !== 'completed') return work
  return { kind: 'completed', definition: { ...written, purpose: { ...purpose, work: work.work } } }
}
